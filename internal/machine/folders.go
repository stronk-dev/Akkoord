package machine

import (
	"crypto/rand"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"github.com/stronk-dev/akkoord/internal/vaultdisk"
)

// Space describes one explicit host grant. Mount and FS are display only.
// ID binds the grant to the physical device as well as the mount path.
type Space struct {
	ID             string `json:"id"`
	Mount          string `json:"mount"`
	FS             string `json:"fs"`
	Total          uint64 `json:"total"`
	Free           uint64 `json:"free"`
	StoreLimit     int64  `json:"store_limit_mib,omitempty"`
	CatalogueLimit int64  `json:"catalogue_limit_mib,omitempty"`
}

// Folder is all the app may send. There is deliberately no path field.
type Folder struct {
	Class     string `json:"class"`
	Space     string `json:"space"`
	BudgetMiB int64  `json:"budget_mib"`
	Rev       int64  `json:"rev"`
	Remove    bool   `json:"remove,omitempty"`
}

type FolderStatus struct {
	Class string `json:"class"`
	Rev   int64  `json:"rev"`
	State string `json:"state"`
	Empty bool   `json:"empty,omitempty"`
}

type managedFolder struct {
	path   string
	budget int64
}

func (f managedFolder) key() string {
	if f.path == "" {
		return ""
	}
	return fmt.Sprintf("%q:%d|", f.path, f.budget)
}

const MaxSpaces = 16

func checkSpaces(grants []string) error {
	if len(grants) > MaxSpaces {
		return errors.New("machine: too many -spaces")
	}
	for _, p := range grants {
		if !filepath.IsAbs(p) || p == "/" || filepath.Clean(p) != p || len(p) > 180 || strings.ContainsAny(p, "\x00\r\n") {
			return errors.New("machine: -spaces requires absolute, clean, non-root paths")
		}
	}
	return nil
}

func spaceID(dev uint64, mount string) string {
	hash := sha256.Sum256([]byte(fmt.Sprintf("%d:%s", dev, mount)))
	return fmt.Sprintf("%x", hash[:16])
}

// Keep fixed stores and machine credentials outside the dedicated subtree.
func (c *Config) reserved(mount string) bool {
	root := filepath.Join(mount, "akkoord") + "/"
	for _, path := range []string{c.Store, c.Catalogue, c.StateDir} {
		if path == "" {
			continue
		}
		fixed := filepath.Clean(path) + "/"
		if strings.HasPrefix(root, fixed) || strings.HasPrefix(fixed, root) {
			return true
		}
	}
	return false
}

// Never create a missing grant on the underlying disk.
func (c *Config) spaces() []Space {
	var out []Space
	for _, p := range c.Spaces {
		if checkSpaces([]string{p}) != nil || c.reserved(p) {
			continue
		}
		fi, err := os.Lstat(p)
		if err != nil || !fi.IsDir() || fi.Mode().Perm()&0022 != 0 {
			continue
		}
		dev, fs := spaceDevice(fi, p)
		free, total := diskSpace(p)
		if total == 0 || fs == "" {
			continue
		}
		out = append(out, Space{ID: spaceID(dev, p), Mount: p, FS: fs, Total: total, Free: free, StoreLimit: c.StoreBudgetMiB, CatalogueLimit: c.CatalogueBudgetMiB})
	}
	return out
}

func (s Space) Allows(class string, budget int64) bool {
	limit := s.StoreLimit
	switch class {
	case "catalogue":
		limit = s.CatalogueLimit
	case "recordings", "backups":
	default:
		return false
	}
	return budget > 0 && budget <= 1<<40 && uint64(budget) <= s.Total>>20 && (limit == 0 || budget <= limit)
}

// applyFolders runs on the control goroutine. Only a verified local path
// reaches a duty, and pinned host flags always take precedence.
func (c *Config) applyFolders(requests []Folder, a *Assignment) bool {
	prev := c.folders
	c.folders, c.pools = nil, nil
	if len(requests) == 0 {
		return len(prev) > 0
	}
	grants := c.spaces()
	seen := map[string]bool{}
	used := map[string]uint64{}
	for _, f := range requests {
		if seen[f.Class] || f.Rev < 1 {
			continue
		}
		seen[f.Class] = true
		var target *managedFolder
		classes := []string{f.Class}
		switch f.Class {
		case "catalogue":
			if c.Catalogue == "" {
				target = &a.catalogue
			}
		case "recordings":
			if c.Store == "" {
				target = &a.recordings
			}
			classes = append(classes, "media")
		case "backups":
			if c.Store == "" {
				target = &a.backups
			}
		default:
			continue
		}
		status := FolderStatus{Class: f.Class, Rev: f.Rev, State: "unavailable"}
		for _, s := range grants {
			if s.ID != f.Space || target == nil {
				continue
			}
			if !s.Allows(f.Class, f.BudgetMiB) || used[s.ID]+uint64(f.BudgetMiB) > s.Total>>20 {
				status.State = "budget"
				break
			}
			if f.Remove && a.Has("class:"+f.Class) {
				status.State = "busy"
				break
			}
			path := filepath.Join(s.Mount, "akkoord", f.Class)
			status.State, status.Empty = s.prepare(f)
			if status.State == "ready" || status.State == "notempty" {
				used[s.ID] += uint64(f.BudgetMiB)
				*target = managedFolder{path, f.BudgetMiB}
				c.pools = append(c.pools, Pool{ID: f.Class, Classes: classes, Path: path, Managed: true, OK: true, Total: s.Total, Free: s.Free})
			}
			break
		}
		c.folders = append(c.folders, status)
	}
	return !slices.Equal(prev, c.folders)
}

// prepare uses descriptor-relative operations under a locally granted
// directory. Do not follow links even within it, cross a nested mount,
// adopt unrelated data, or recursively delete anything.
func (s Space) prepare(f Folder) (string, bool) {
	root, err := os.OpenRoot(s.Mount)
	if err != nil {
		return "unavailable", false
	}
	defer root.Close()
	fi, err := root.Stat(".")
	if err != nil {
		return "unavailable", false
	}
	dev, _ := spaceDevice(fi, s.Mount)
	if s.ID != spaceID(dev, s.Mount) {
		return "unavailable", false
	}
	dir := "akkoord"
	name := filepath.Join(dir, f.Class)
	for _, p := range []string{dir, name} {
		info, err := root.Lstat(p)
		if os.IsNotExist(err) {
			if f.Remove {
				return "removed", false
			}
			if root.Mkdir(p, 0700) != nil {
				return "unavailable", false
			}
			info, err = root.Lstat(p)
		}
		if err != nil || !info.IsDir() || info.Mode().Perm()&0022 != 0 || !ownedFolder(info, dev) {
			return "unavailable", false
		}
	}
	d, err := root.Open(name)
	if err != nil {
		return "unavailable", false
	}
	_, err = d.Readdirnames(1)
	d.Close()
	if err != nil && !errors.Is(err, io.EOF) {
		return "unavailable", false
	}
	empty := errors.Is(err, io.EOF)
	marker := filepath.Join(dir, "."+f.Class+"-space")
	if _, err := root.Lstat(marker); os.IsNotExist(err) && empty && !f.Remove {
		m, err := root.OpenFile(marker, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err != nil {
			return "unavailable", false
		}
		_, err = m.WriteString(s.ID)
		if m.Close() != nil || err != nil {
			return "unavailable", false
		}
	}
	info, err := root.Lstat(marker)
	if err != nil || !info.Mode().IsRegular() || info.Size() != int64(len(s.ID)) {
		return "unavailable", false
	}
	id, err := root.ReadFile(marker)
	if err != nil || string(id) != s.ID {
		return "unavailable", false
	}
	if f.Remove && empty {
		if root.Remove(name) != nil {
			return "unavailable", false
		}
		root.Remove(marker)
		return "removed", false
	}
	check := filepath.Join(name, vaultdisk.CheckPrefix+rand.Text())
	probe, err := root.OpenFile(check, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return "unavailable", false
	}
	probe.Close()
	if root.Remove(check) != nil {
		return "unavailable", false
	}
	if f.Remove {
		return "notempty", false
	}
	return "ready", empty
}
