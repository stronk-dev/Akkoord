package vaultcodec

import (
	"container/list"
	"context"
	"encoding/hex"
	"errors"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strings"
	"sync"
	"time"
)

// Cache entries are disposable encoded chunks. A pin belongs to an active
// reader until it moves to another chunk or closes. Never hold the cache lock
// during a remote operation. A full or unwritable cache just skips admission.
type cache struct {
	sync.Mutex
	dir                  string
	used, limit, reserve int64
	extra                func() int64
	byName               map[string]*list.Element
	lru                  list.List
}

type entry struct {
	name   string
	size   int64
	pins   int
	remove bool
}

var cacheName = regexp.MustCompile(`^[a-f0-9]{64}-[a-f0-9]{64}-[a-f0-9]{1,16}\.avc1$`)

// CountCachedChunks indexes names only. Never open the live cache here:
// initialization can prune entries. Matches are hints, not verified bytes.
func CountCachedChunks(dir, keyDir string) (func(target, key string) int, error) {
	integrity, err := readKey(keyDir, "integrity")
	if err != nil {
		return nil, err
	}
	counts := make(map[string]int)
	entries, err := os.ReadDir(dir)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	for _, e := range entries {
		if e.Type().IsRegular() && cacheName.MatchString(e.Name()) {
			counts[e.Name()[:64]]++
		}
	}
	return func(target, key string) int {
		s := Storage{cfg: Config{Target: target}, integrity: integrity}
		return counts[hex.EncodeToString(s.identity(key))]
	}, nil
}

func (s *Storage) CacheUsed() int64 {
	if s.cache == nil {
		return 0
	}
	s.cache.Lock()
	defer s.cache.Unlock()
	return s.cache.used
}

func newCache(cfg Config) (*cache, error) {
	dir := cfg.CacheDir
	if err := os.MkdirAll(dir, 0700); err != nil {
		return nil, err
	}
	paths, err := os.ReadDir(dir)
	if err != nil {
		return nil, err
	}
	c := &cache{dir: dir, limit: cfg.CacheBytes, reserve: cfg.ReserveBytes, extra: cfg.ExtraReserve, byName: make(map[string]*list.Element)}
	type existing struct {
		e        *entry
		modified time.Time
	}
	var found []existing
	for _, p := range paths {
		if !cacheName.MatchString(p.Name()) {
			continue
		}
		st, err := p.Info()
		if err != nil || !st.Mode().IsRegular() {
			continue
		}
		found = append(found, existing{&entry{name: p.Name(), size: st.Size()}, st.ModTime()})
	}
	sort.Slice(found, func(i, j int) bool { return found[i].modified.Before(found[j].modified) })
	for _, x := range found {
		c.add(x.e)
	}
	c.room(0)
	return c, nil
}

func (c *cache) add(e *entry) {
	c.byName[e.name] = c.lru.PushFront(e)
	c.used += e.size
}

func (c *cache) drop(e *entry) bool {
	e.remove = true
	if e.pins != 0 {
		return false
	}
	if err := os.Remove(filepath.Join(c.dir, e.name)); err != nil && !errors.Is(err, os.ErrNotExist) {
		return false
	}
	c.lru.Remove(c.byName[e.name])
	delete(c.byName, e.name)
	c.used -= e.size
	return true
}

func (c *cache) purge(prefix string) {
	c.Lock()
	defer c.Unlock()
	for key, l := range c.byName {
		if strings.HasPrefix(key, prefix) {
			c.drop(l.Value.(*entry))
		}
	}
}

func (c *cache) release(e *entry) {
	c.Lock()
	defer c.Unlock()
	e.pins--
	if e.remove && e.pins == 0 {
		c.drop(e)
	}
}

func (c *cache) room(n int64) bool {
	if n > c.limit {
		return false
	}
	keep := uint64(c.reserve)
	if n > 0 && c.extra != nil {
		pending := c.extra()
		if pending < 0 {
			return false
		}
		keep += uint64(pending)
	}
	for cur := c.lru.Back(); ; {
		if c.used <= c.limit-n {
			if n == 0 {
				return true
			}
			free, ok := diskFree(c.dir)
			if !ok {
				return false
			}
			if free >= keep && free-keep >= uint64(n) {
				return true
			}
		}
		if cur == nil {
			return false
		}
		e := cur.Value.(*entry)
		cur = cur.Prev()
		if e.pins == 0 {
			c.drop(e)
		}
	}
}

func (c *cache) load(name string, f *format, i int64) (*entry, []byte) {
	c.Lock()
	defer c.Unlock()
	l := c.byName[name]
	if l == nil {
		return nil, nil
	}
	e := l.Value.(*entry)
	if e.remove {
		return nil, nil
	}
	path := filepath.Join(c.dir, name)
	if st, err := os.Lstat(path); err == nil && st.Mode().IsRegular() && st.Size() == f.length(i)+f.extra {
		if b, err := os.ReadFile(path); err == nil {
			if p, err := f.open(i, b); err == nil {
				c.lru.MoveToFront(l)
				e.pins++
				return e, p
			}
		}
	}
	c.drop(e)
	return nil, nil
}

func (c *cache) store(ctx context.Context, name string, b []byte) *entry {
	c.Lock()
	defer c.Unlock()
	// An outstanding read that finishes after Delete must not repopulate
	// the cache. Cancellation precedes purge, which holds this same lock.
	if ctx.Err() != nil {
		return nil
	}
	if l := c.byName[name]; l != nil {
		e := l.Value.(*entry)
		if e.remove {
			return nil
		}
		c.lru.MoveToFront(l)
		e.pins++
		return e
	}
	n := int64(len(b))
	if !c.room(n) {
		return nil
	}
	path := filepath.Join(c.dir, name)
	file, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return nil
	}
	_, err = file.Write(b)
	if closeErr := file.Close(); err != nil || closeErr != nil {
		os.Remove(path)
		return nil
	}
	e := &entry{name: name, size: n, pins: 1}
	c.add(e)
	return e
}
