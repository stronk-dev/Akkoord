package server

import (
	"context"

	"github.com/stronk-dev/akkoord/internal/store"
)

const DefaultRecordingReserveMiB = diskReserve >> 20

// WithRecordingReserve sets the free space floor on the recordings volume.
// A zero value keeps the default. Media may be on a different volume.
func WithRecordingReserve(bytes uint64) Option {
	return func(s *server) {
		if bytes > 0 {
			s.recReserve = bytes
		}
	}
}

// Aggregate across all workspaces, including private uploads. Admin only.
type recordingSpace struct {
	Known   bool   `json:"known"`
	Free    uint64 `json:"free"`
	Reserve uint64 `json:"reserve"`
	Pending uint64 `json:"pending"`
	Paused  bool   `json:"paused"`
}

// Check by subtraction so even a very large configured floor cannot wrap.
func (d recordingSpace) fits(bytes uint64) bool {
	return !d.Known || d.Free >= d.Reserve && d.Free-d.Reserve >= d.Pending &&
		d.Free-d.Reserve-d.Pending >= bytes
}

// Allow one more upload chunk even after the expected derived writes.
func (d recordingSpace) canDerive(bytes int64) bool {
	return d.fits(maxChunk + uint64(max(bytes, 1)))
}

func (s *server) recordingSpace(ctx context.Context) (recordingSpace, error) {
	d := recordingSpace{Reserve: s.recReserve}
	if s.recDir == "" {
		return d, nil
	}
	// The file is written before received advances. Read SQLite first so
	// concurrent chunks can only make this estimate more conservative.
	err := s.st.DB.QueryRowContext(ctx, `SELECT coalesce(sum(max(size-received, 0)), 0)
		FROM recordings WHERE state='uploading'`).Scan(&d.Pending)
	if err != nil {
		return d, err
	}
	d.Free, d.Known = s.recFree(s.recDir)
	d.Paused = !d.canDerive(0)
	return d, nil
}

// Serialize admission through the insert so simultaneous POSTs cannot both
// claim the same space. Reservations live in SQLite and survive a restart.
func (s *server) admitRecording(ctx context.Context, m store.Member, rec store.Recording) (store.Recording, error) {
	s.recAdmission.Lock()
	defer s.recAdmission.Unlock()
	d, err := s.recordingSpace(ctx)
	if err != nil {
		return store.Recording{}, err
	}
	if !d.fits(uint64(rec.Size)) {
		return store.Recording{}, errDiskFull
	}
	return s.st.CreateRecording(ctx, m, rec)
}

// Derived files are lower priority than accepted uploads and the next chunk.
func (s *server) roomFor(bytes int64) error {
	d, err := s.recordingSpace(s.jobs.ctx)
	if err != nil {
		return err
	}
	if !d.canDerive(bytes) {
		return errDiskFull
	}
	return nil
}
