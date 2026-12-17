package vaultdisk

import (
	"context"
	"errors"
	"os"
	"slices"
	"strings"
)

// List checks each installed object's envelope, never exposing partial keys.
func (d *Disk) List(ctx context.Context) ([]string, error) {
	return d.Inventory(ctx, false)
}

// Inventory optionally includes staging names, distinguished by a prefix
// outside the object alphabet. Never count them as installed or readable.
func (d *Disk) Inventory(ctx context.Context, stages bool) ([]string, error) {
	if err := ctx.Err(); err != nil {
		return nil, err
	}
	r, err := d.root()
	if err != nil {
		return nil, err
	}
	defer r.Close()
	keys, _, _, err := inventory(ctx, r, true, stages)
	if err != nil {
		return nil, err
	}
	slices.Sort(keys)
	return keys, nil
}

// Status counts actual payload bytes, including staging. Free also accounts
// for the rest of outstanding writes and the operator's logical byte budget.
func (d *Disk) Status() (free, used int64, err error) {
	r, err := d.root()
	if err != nil {
		return 0, 0, err
	}
	defer r.Close()
	return d.capacity(r, 0)
}

func (d *Disk) capacity(r *os.Root, extra int64) (int64, int64, error) {
	_, used, reserved, err := inventory(context.Background(), r, false, false)
	if err != nil {
		return 0, 0, err
	}
	free, err := available(r)
	if err != nil {
		return 0, 0, err
	}
	free -= reserved + extra
	if d.cfg.Budget > 0 {
		free = min(free, d.cfg.Budget-used-reserved)
	}
	return max(0, free), used, nil
}

func (d *Disk) reserve(r *os.Root, size int64) error {
	free, _, err := d.capacity(r, headerSize)
	if err != nil {
		return err
	}
	if size > free {
		return ErrUnavailable
	}
	return nil
}

func inventory(ctx context.Context, r *os.Root, list, stages bool) ([]string, int64, int64, error) {
	names, err := namesIn(r)
	if err != nil {
		return nil, 0, 0, err
	}
	var keys []string
	var used, reserved int64
	for _, name := range names {
		if err := ctx.Err(); err != nil {
			return nil, 0, 0, err
		}
		key, installed := strings.CutSuffix(name, ready)
		if !installed {
			if list && stages {
				if k, ok := strings.CutSuffix(name, pending); ok && validKey.MatchString(k) {
					keys = append(keys, "~"+k)
				}
				if k, ok := strings.CutSuffix(name, creating); ok && validKey.MatchString(k) {
					keys = append(keys, "~"+k)
				}
				continue
			}
			if list || !strings.HasSuffix(name, pending) {
				continue
			}
			key = strings.TrimSuffix(name, pending)
		}
		if !validKey.MatchString(key) {
			return nil, 0, 0, ErrConflict
		}
		f, err := regular(r, name, os.O_RDONLY)
		if errors.Is(err, os.ErrNotExist) {
			continue // concurrent rename or explicit deletion
		}
		if err != nil {
			return nil, 0, 0, err
		}
		o, n, err := inspect(f, installed)
		f.Close()
		if err != nil {
			return nil, 0, 0, err
		}
		used += n
		reserved += o.size - n
		if list {
			keys = append(keys, key)
		}
	}
	return keys, used, reserved, nil
}

// CheapStatus validates the mount set and worker marker without scanning
// objects. Use this on heartbeats between capacity and inventory checks.
func (d *Disk) CheapStatus() error {
	r, err := d.root()
	if err != nil {
		return err
	}
	if r.Close() != nil {
		return ErrUnavailable
	}
	return nil
}
