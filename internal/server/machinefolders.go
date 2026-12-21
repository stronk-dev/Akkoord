package server

import (
	"encoding/json"
	"github.com/stronk-dev/akkoord/internal/machine"
	"github.com/stronk-dev/akkoord/internal/store"
	"io"
	"net/http"
	"slices"
)

// adminMachineFolder changes one allocation, never the machine's duties.
// Unknown fields (especially paths) are errors, even for an administrator.
func (s *server) adminMachineFolder(w http.ResponseWriter, r *http.Request) {
	var in machine.Folder
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, 2048))
	dec.DisallowUnknownFields()
	if dec.Decode(&in) != nil || dec.Decode(new(any)) != io.EOF || in.Rev < 1 {
		writeErr(w, http.StatusBadRequest, "invalid folder request")
		return
	}
	ctx := r.Context()
	m, err := s.st.MachineByID(ctx, r.PathValue("id"))
	if err != nil {
		adminErr(w, err)
		return
	}
	if m.Transport == "builtin" {
		adminErr(w, store.ErrBuiltin)
		return
	}
	if in.Rev != m.Rev || m.State != "active" {
		adminErr(w, store.ErrStale)
		return
	}
	var offer machine.Offers
	json.Unmarshal(m.Offers, &offer)
	i := slices.IndexFunc(offer.Spaces, func(g machine.Space) bool { return g.ID == in.Space })
	if i < 0 || !offer.Spaces[i].Allows(in.Class, in.BudgetMiB) {
		writeErr(w, http.StatusBadRequest, "unknown space, class or budget")
		return
	}
	for _, p := range offer.Pools {
		if !p.Managed && slices.Contains(p.Classes, in.Class) {
			writeErr(w, http.StatusConflict, "folder already configured on the host")
			return
		}
	}
	fs, err := s.st.MachineFolders(ctx, m.ID)
	if err != nil {
		serverErr(w, err)
		return
	}
	var current, others int64
	for _, f := range fs {
		if f.Class == in.Class {
			current = f.BudgetMiB
		} else if f.Space == in.Space {
			others += f.BudgetMiB
		}
	}
	grant := offer.Spaces[i]
	if !in.Remove && (uint64(in.BudgetMiB+others) > grant.Total>>20 || uint64(max(0, in.BudgetMiB-current)) > grant.Free>>20) {
		writeErr(w, http.StatusBadRequest, "insufficient disk space")
		return
	}
	f := store.MachineFolder{Class: in.Class, Space: in.Space, BudgetMiB: in.BudgetMiB, Rev: in.Rev}
	if err := s.st.SetMachineFolder(ctx, s.actor(r), m.ID, f, in.Remove); err != nil {
		adminErr(w, err)
		return
	}
	s.adminChanged()
	writeJSON(w, http.StatusOK, map[string]int64{"rev": m.Rev + 1})
}

func (l *machineLink) controlFolders(r *http.Request, id string, in machine.Offers) ([]machine.Folder, error) {
	ctx := r.Context()
	changed := false
	for _, ack := range in.Folders[:min(3, len(in.Folders))] {
		switch ack.State {
		case "ready", "removed", "unavailable", "notempty", "busy", "budget":
		default:
			continue
		}
		updated, err := l.s.st.AcknowledgeFolder(ctx, id, store.MachineFolder{Class: ack.Class, Rev: ack.Rev, State: ack.State, Empty: ack.Empty && ack.State == "ready"})
		if err != nil {
			return nil, err
		}
		changed = changed || updated
	}
	if changed {
		l.s.adminChanged()
	}
	fs, err := l.s.st.MachineFolders(ctx, id)
	if err != nil {
		return nil, err
	}
	var out []machine.Folder
	for _, f := range fs {
		out = append(out, machine.Folder{Class: f.Class, Space: f.Space, BudgetMiB: f.BudgetMiB, Rev: f.Rev, Remove: f.State == "removing"})
	}
	return out, nil
}
