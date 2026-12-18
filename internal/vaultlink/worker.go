package vaultlink

import (
	"context"
	"crypto/rand"
	"errors"
	"net/http"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/stronk-dev/akkoord/internal/vaultdisk"
	"github.com/stronk-dev/akkoord/internal/version"
)

// Each lane owns its own outbound connections. In particular a multi-GB
// upload or a long verification must never delay heartbeats or a seek.
type worker struct {
	cfg     WorkerConfig
	boot    string
	disk    *vaultdisk.Disk
	cat     CatalogueService
	online  atomic.Bool
	changed atomic.Bool
}

// CatalogueService answers catalogue and query operations on a worker
// whose host opted in. It returns a JSON reply or a protocol code such as
// "refused", "stale" or "unavailable". It never sees object keys.
type CatalogueService interface {
	Handle(ctx context.Context, op string, body []byte) ([]byte, string)
}

// Run serves objects from disk and, when cat is not nil, the catalogue.
func Run(ctx context.Context, dir string, c WorkerConfig, disk *vaultdisk.Disk, cat CatalogueService) error {
	cfg, deadline, err := credentials(dir, false)
	if err != nil {
		return err
	}
	if !address(c.Server) || !validID.MatchString(c.ID) {
		return errConfig
	}
	w := &worker{cfg: c, boot: rand.Text(), disk: disk, cat: cat}
	var wg sync.WaitGroup
	ctx, cancel := context.WithDeadline(ctx, deadline)
	defer cancel()
	lanes := []string{"status", control, bulk, listen, listen, listen, listen}
	caps := []string{"objects"}
	if cat != nil {
		// Separate lanes: a long build never delays a search or a heartbeat.
		lanes = append(lanes, catalog, query, query)
		caps = append(caps, "catalogue")
	}
	for _, lane := range lanes {
		t := &http.Transport{TLSClientConfig: cfg.Clone(), ForceAttemptHTTP2: true, IdleConnTimeout: 40 * time.Second, TLSHandshakeTimeout: 5 * time.Second}
		client := &http.Client{Transport: t, Timeout: 25 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
		wg.Add(1)
		go func() {
			defer wg.Done()
			defer client.CloseIdleConnections()
			delay := time.Second
			var free, used int64
			var next time.Time
			for ctx.Err() == nil {
				var wait time.Duration
				switch {
				case lane == "status":
					e := disk.CheapStatus()
					if e == nil && (next.IsZero() || time.Now().After(next) || w.changed.Swap(false)) {
						free, used, e = disk.Status()
						next = time.Now().Add(5 * time.Minute)
					}
					if e != nil {
						next = time.Time{}
					}
					f := frame{Version: version.Worker(), Free: max(free, 0), Used: max(used, 0), Caps: caps}
					if e != nil {
						f.Code = "unavailable"
					}
					_, err := w.post(ctx, client, lane, "status", f)
					w.online.Store(err == nil && e == nil)
					wait = 5 * time.Second
				case !w.online.Load():
					wait = 250 * time.Millisecond
				default:
					cmd, err := w.post(ctx, client, lane, "poll", frame{})
					if err == nil && cmd.Token != "" {
						out := w.apply(ctx, lane, cmd)
						out.Token = cmd.Token
						_, err = w.post(ctx, client, lane, "reply", out)
					}
					if err != nil {
						wait = delay
						delay = min(8*time.Second, delay*2)
					} else {
						delay = time.Second
					}
				}
				if wait != 0 {
					select {
					case <-ctx.Done():
						return
					case <-time.After(wait):
					}
				}
			}
		}()
	}
	wg.Wait()
	if errors.Is(ctx.Err(), context.DeadlineExceeded) {
		return errPeer
	}
	return nil
}

func (w *worker) post(ctx context.Context, c *http.Client, lane, path string, f frame) (frame, error) {
	req, err := http.NewRequestWithContext(ctx, "POST", "https://"+w.cfg.Server+protocol+path, f.reader())
	if err != nil {
		return frame{}, err
	}
	req.Header.Set("X-Target", w.cfg.ID)
	req.Header.Set("X-Session", w.boot)
	req.Header.Set("X-Lane", lane)
	req.Header.Set("X-Request", f.Token)
	res, err := c.Do(req)
	if err != nil {
		return frame{}, err
	}
	defer res.Body.Close()
	if res.StatusCode == 204 {
		return frame{}, nil
	}
	if res.StatusCode != 200 || path != "poll" {
		return frame{}, errFrame
	}
	limit := int64(blockSize)
	if lane == bulk {
		limit = writeSize
	}
	v, err := decode(res.Body, limit)
	if err != nil || !validKey.MatchString(v.Token) {
		return frame{}, errFrame
	}
	return v, nil
}

func (w *worker) apply(ctx context.Context, lane string, f frame) frame {
	var out frame
	if want := catalogueOps[f.Op]; want != "" {
		if want != lane || f.Key != "" || len(f.Data) > maxBody {
			return frame{Code: "conflict"}
		}
		if w.cat == nil {
			return frame{Code: "refused"}
		}
		data, code := w.cat.Handle(ctx, f.Op, f.Data)
		if code != "" {
			return frame{Code: code}
		}
		if len(data) > maxBody {
			return frame{Code: "conflict"}
		}
		return frame{Data: data}
	}
	if f.Op != "list" && !validKey.MatchString(f.Key) {
		return frame{Code: "conflict"}
	}
	d := w.disk
	var err error
	switch {
	case lane == control && f.Op == "list":
		var keys []string
		keys, err = d.Inventory(ctx, f.Stages)
		if err == nil {
			out.Size = int64(len(keys))
			out.Data = []byte(strings.Join(keys, "\n"))
			if len(out.Data) > maxList {
				return frame{Code: "conflict"}
			}
		}
	case lane == listen && f.Op == "stat":
		out.Size, out.Digest, err = d.Stat(f.Key)
	case lane == listen && f.Op == "read" && f.Offset >= 0 && f.Size > 0 && f.Size <= blockSize:
		out.Data, err = d.Read(f.Key, f.Offset, f.Size)
	case lane == bulk && f.Op == "begin":
		out.WriteMax = writeSize
		out.Offset, err = d.Begin(f.Key, f.Size, f.Digest)
	case lane == bulk && f.Op == "write":
		err = d.Write(f.Key, f.Offset, f.Data)
		out.Offset = f.Offset + int64(len(f.Data))
	case lane == bulk && f.Op == "commit":
		err = d.Commit(f.Key, f.Size, f.Digest)
		w.changed.Store(true)
		if err == nil {
			out.Key = f.Key
			out.Size, out.Digest, err = d.Stat(f.Key)
		}
	case lane == bulk && f.Op == "delete":
		err = d.Delete(f.Key)
		w.changed.Store(true)
	default:
		return frame{Code: "conflict"}
	}
	switch {
	case err == nil:
		return out
	case errors.Is(err, vaultdisk.ErrUnavailable):
		return frame{Code: "unavailable"}
	case errors.Is(err, vaultdisk.ErrConflict):
		return frame{Code: "conflict"}
	case errors.Is(err, os.ErrNotExist):
		return frame{Code: "missing"}
	default:
		return frame{Code: "unavailable"}
	}
}
