package server

// Two stores at once (M65; band leader's decision, 25 Dec 2026: "Ja, per
// soort of band"): a server may keep originals away from this server on
// the recordings machine and on the S3 backend together. Per band, and
// for the server, the admin names which one (storage_choices): the
// machine, S3, or the machine with S3 for a new original that no longer
// fits on it. Video with its own policy names its store there ('worker'
// or 's3'). Every copy carries its target, so reads, backups and cleanup
// find it in whichever store holds it; a copy in a store the choice no
// longer names moves on its next storage check, through this server's own
// verified copy. Each store keeps its own key set. With one store, the
// choice does not apply and everything works as before.

import (
	"context"

	"github.com/stronk-dev/akkoord/internal/recstore"
	"github.com/stronk-dev/akkoord/internal/store"
)

// overflowMargin: what a machine keeps free beyond a new original before
// "machine>s3" sends it to S3.
const overflowMargin = 1 << 30

// bothStores: the S3 backend is open and a machine holds recordings
// beside it, so the store choices apply.
func (s *server) bothStores() bool { return s.s3store != nil && s.machineTarget() != "" }

// machineTarget and s3Target name each store a new copy may go to (""
// when absent). The machine's store counts once a machine holds
// class:recordings: a server with S3 and machines only for backups or
// processing keeps placing originals in S3, as before (M65). Reads find
// every copy by its target either way (storeAt).
func (s *server) machineTarget() string {
	if isVaultTarget(s.target) && s.remote != nil && s.classHolder("recordings") != "" {
		return s.target
	}
	return ""
}
func (s *server) s3Target() string {
	if s.s3store != nil {
		return s.s3target
	}
	if s.remote != nil && s.target != "" && !isVaultTarget(s.target) {
		return s.target
	}
	return ""
}

// storeAt is the open store that holds copies under target, or nil.
func (s *server) storeAt(target string) recstore.Storage {
	switch {
	case target == "":
		return nil
	case target == s.target:
		return s.remote
	case target == s.s3target:
		return s.s3store
	}
	return nil
}

// vaultInUse: the machine's store is the one Beheer speaks of: there is
// one, and either no S3 beside it or a machine holds recordings. A server
// with S3 and machines only for backups or processing shows S3 alone.
func (s *server) vaultInUse() bool {
	if s.vault == nil {
		return false
	}
	return s.s3store == nil || s.machineTarget() != ""
}

// storeTargets lists the open stores' targets, the machine first.
func (s *server) storeTargets() []string {
	var out []string
	if s.remote != nil && s.target != "" {
		out = append(out, s.target)
	}
	if s.s3store != nil && s.s3target != "" {
		out = append(out, s.s3target)
	}
	return out
}

// pickTarget is where a new copy goes, for a store choice and size. With
// one store, that store. free reports the machine's free bytes and
// whether it is known.
func pickTarget(choice, machine, s3 string, size int64, free func() (int64, bool)) string {
	if machine == "" {
		return s3
	}
	if s3 == "" {
		return machine
	}
	switch choice {
	case store.StoreS3:
		return s3
	case store.StoreOverflow:
		if n, ok := free(); ok && n < size+overflowMargin {
			return s3
		}
	}
	return machine
}

// acceptsTarget: a copy under target may stay there for this choice. With
// one store, only that store. Without a saved choice ("") and with the
// overflow choice, either store keeps what it holds.
func acceptsTarget(choice, machine, s3, target string) bool {
	if target == "" {
		return false
	}
	if machine == "" || s3 == "" {
		return target == machine || target == s3
	}
	switch choice {
	case store.StoreMachine:
		return target == machine
	case store.StoreS3:
		return target == s3
	}
	return target == machine || target == s3
}

// pickTarget and acceptsTarget for this server. Without a store a new
// copy may go to (a machine store whose holder is gone, say), the store
// configured: copies wait there as before.
func (s *server) pickTarget(choice string, size int64) string {
	if t := pickTarget(choice, s.machineTarget(), s.s3Target(), size, s.machineFree); t != "" {
		return t
	}
	return s.target
}
func (s *server) acceptsTarget(choice, target string) bool {
	m, s3 := s.machineTarget(), s.s3Target()
	if m == "" && s3 == "" {
		return target != "" && target == s.target
	}
	return acceptsTarget(choice, m, s3, target)
}

// machineFree: the free bytes the recordings machine last reported.
func (s *server) machineFree() (int64, bool) {
	if s.freeStub != nil {
		return s.freeStub()
	}
	_, h := s.objectsHub()
	if h == nil {
		return 0, false
	}
	st := h.Status()
	if !st.Connected || st.Free <= 0 {
		return 0, false
	}
	return st.Free, true
}

// storeKind names a target for Beheer: "machine", "s3" or "".
func (s *server) storeKind(target string) string {
	switch {
	case target == "":
		return ""
	case target == s.machineTarget():
		return "machine"
	case target == s.s3Target():
		return "s3"
	}
	return ""
}

// recordingStoreFor: the store choice of a band (0: the server's).
func (s *server) recordingStoreFor(ctx context.Context, ws int64) string {
	if !s.bothStores() {
		return ""
	}
	return s.st.StoreFor(ctx, ws)
}
