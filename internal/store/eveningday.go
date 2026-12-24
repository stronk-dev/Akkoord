package store

import "context"

// SetLineForOrganiser: a band's own line on a mediated evening (W34): whether
// its stage plot shows on the organiser's status page, and the band's
// aanspreekpunt for the day, the lid who saves it with the phone they give
// (none without a phone; member names otherwise stay in the band). Not a
// term of the agreement: no confirmation is asked again and the card's
// revision stays, so nobody's confirm turns stale over it. A committee's programme has its own
// (SetLineBrings).
func (s *Store) SetLineForOrganiser(ctx context.Context, m Member, id int64, plot bool, phone string) error {
	if m.Tier != TierLid {
		return ErrForbidden
	}
	contact := ""
	if phone != "" {
		contact = m.DisplayName + " · " + phone
	}
	res, err := s.DB.ExecContext(ctx, `UPDATE evening_lines SET plot=?, contact=? WHERE request_id=? AND workspace_id=? AND party='band' AND cancelled_at IS NULL
		AND EXISTS(SELECT 1 FROM evening_requests WHERE id=? AND mode!='programma' AND cancelled_at IS NULL)`, plot, contact, id, m.Workspace.ID, id)
	if err != nil {
		return err
	}
	if n, _ := res.RowsAffected(); n == 0 {
		return ErrNotFound
	}
	return nil
}

// LastRequest: the newest request or programme under an organiser's code
// (Nieuwe aanvraag starts from it, W34); ErrNotFound for an unknown code.
func (s *Store) LastRequest(ctx context.Context, typed string) (EveningRequest, error) {
	list, err := s.OrganiserRequests(ctx, typed)
	if err != nil {
		return EveningRequest{}, err
	}
	return s.request(ctx, s.DB, list[0].ID)
}
