package server

import (
	"context"
	"errors"
	"html"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/store"
)

// One evening, two bands (E80, DESIGN §10.14b): the agreement card of a
// double bill, read and changed by members of the two bands only (a lid
// changes, after probation; an invaller reads). The venue gets one link
// with the running order and both bands' stage plots.
//
//	GET  /api/samen?event=ID            the card of the band's own gig (404: none)
//	GET  /api/samen/options?event=ID    bands the host may make an evening with
//	POST /api/samen {reaction|guest, event|day,part,start,place}   start (host lid)
//	GET  /api/samen/{id}                the card
//	POST /api/samen/{id} {action, rev, …}                          change (store.BillEdit)
//	POST /api/samen/{id}/costs {description, amount, split, …}     a cost or revenue
//	GET  /api/samen/{id}/live           the per-set consent now (streaming)
//	GET  /optreden/{key}                the venue page (gigLink falls through to it)
//	GET  /optreden/{key}/agenda.ics     the evening as one calendar entry
func (s *server) billRoutes(mux *http.ServeMux) {
	mux.Handle("GET /api/samen", s.auth(s.billOfEvent))
	mux.Handle("GET /api/samen/options", s.auth(s.billOptions))
	mux.Handle("POST /api/samen", s.auth(s.startBill))
	mux.Handle("GET /api/samen/{id}", s.auth(s.getBill))
	mux.Handle("POST /api/samen/{id}", s.auth(s.editBill))
	mux.Handle("POST /api/samen/{id}/costs", s.auth(s.billCost))
	mux.Handle("GET /api/samen/{id}/live", s.auth(s.billLive))
}

func billErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, store.ErrStale):
		writeErr(w, http.StatusConflict, "stale")
	case errors.Is(err, store.ErrEveningState):
		writeErr(w, http.StatusConflict, "state")
	default:
		storeErr(w, err)
	}
}

// pingBill: both bands' open planners and event pages reload.
func (s *server) pingBill(bands []int64) {
	for _, ws := range bands {
		s.hub.publish(ws, liveEvent{Type: "changed", Topic: "planner"})
	}
}

type billOut struct {
	store.BillCard
	Venue string `json:"venue_url,omitempty"` // only in the answer that made the link
}

func (s *server) billOfEvent(w http.ResponseWriter, r *http.Request) {
	ev, _ := strconv.ParseInt(r.URL.Query().Get("event"), 10, 64)
	c, err := s.st.BillForEvent(r.Context(), member(r), ev)
	if err != nil {
		billErr(w, err)
		return
	}
	writeJSON(w, 200, billOut{BillCard: c})
}

func (s *server) billOptions(w http.ResponseWriter, r *http.Request) {
	m := member(r)
	if m.Tier != store.TierLid {
		writeJSON(w, 200, []store.BillOption{})
		return
	}
	ev, _ := strconv.ParseInt(r.URL.Query().Get("event"), 10, 64)
	opts, err := s.st.BillOptions(r.Context(), m, ev)
	if err != nil {
		billErr(w, err)
		return
	}
	writeJSON(w, 200, opts)
}

func (s *server) startBill(w http.ResponseWriter, r *http.Request) {
	var in store.BillStart
	if !readJSON(w, r, &in) {
		return
	}
	in.Place = cleanName(in.Place, 120)
	c, told, err := s.st.StartBill(r.Context(), member(r), in)
	if err != nil {
		billErr(w, err)
		return
	}
	s.hub.publishMembers(told, liveEvent{Type: "changed", Topic: "notices"})
	s.pingBill([]int64{c.Host.Band, c.Guest.Band})
	s.pingLinkedBands(r)
	writeJSON(w, 200, billOut{BillCard: c})
}

func (s *server) getBill(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	c, err := s.st.BillCard(r.Context(), member(r), id)
	if err != nil {
		billErr(w, err)
		return
	}
	writeJSON(w, 200, billOut{BillCard: c})
}

func (s *server) editBill(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var e store.BillEdit
	if !readJSON(w, r, &e) {
		return
	}
	if e.Reason != "" {
		var ok bool
		if e.Reason, ok = cleanText(e.Reason, 200); !ok {
			writeErr(w, 400, "invalid reason")
			return
		}
	}
	if e.Line != nil {
		e.Line.Contact = cleanName(e.Line.Contact, 80)
	}
	res, err := s.st.EditBill(r.Context(), member(r), id, e)
	if err != nil {
		billErr(w, err)
		return
	}
	s.hub.publishMembers(res.Told, liveEvent{Type: "changed", Topic: "notices"})
	s.pingBill(res.Bands)
	s.pingLinkedBands(r)
	out := billOut{BillCard: res.Card}
	if res.VenueKey != "" {
		out.Venue = s.baseURL(r) + "/optreden/" + res.VenueKey
	}
	writeJSON(w, 200, out)
}

func (s *server) billCost(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	var in store.BillCost
	if !readJSON(w, r, &in) {
		return
	}
	in.Description = cleanName(in.Description, 120)
	res, err := s.st.AddBillCost(r.Context(), member(r), id, in)
	if err != nil {
		billErr(w, err)
		return
	}
	s.hub.publishMembers(res.Told, liveEvent{Type: "changed", Topic: "notices"})
	s.pingBill(res.Bands)
	writeJSON(w, 200, billOut{BillCard: res.Card})
}

func (s *server) billLive(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(w, r)
	if !ok {
		return
	}
	c, err := s.st.BillCard(r.Context(), member(r), id)
	if err != nil {
		billErr(w, err)
		return
	}
	host := c.Host.Event
	if host == 0 {
		host, _ = s.st.BillHostEvent(r.Context(), c.Guest.Band, c.Guest.Event)
	}
	l, ok := s.st.BillLiveFor(r.Context(), host, time.Now())
	if !ok {
		writeErr(w, 404, "not found")
		return
	}
	writeJSON(w, 200, l)
}

// billVenue serves the venue's one link of a shared evening: the running
// order and, per band, its input list and stage plot. No member names
// beyond the plot's first names, no money, notes or contacts.
func (s *server) billVenue(w http.ResponseWriter, r *http.Request, key string) bool {
	ctx := r.Context()
	v, err := s.st.BillByVenueKey(ctx, key)
	if err != nil {
		return false
	}
	briefHeaders(w)
	t := s.publicText(w, r) // the visitor's language (E80): nl, en, de or fr, with the switch at the foot
	c := v.Card
	e := html.EscapeString
	day := t.Long(c.Day)
	title := c.Listing + " · " + day
	desc := t.T("pub.venue.desc")
	base := s.baseURL(r)
	var sb strings.Builder
	sb.WriteString(`<!doctype html><html lang="` + t.Lang + `"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><meta name="robots" content="noindex">`)
	sb.WriteString(`<meta property="og:type" content="website"><meta property="og:site_name" content="Akkoord"><meta property="og:title" content="` + e(title) + `"><meta property="og:description" content="` + e(desc) + `"><meta name="description" content="` + e(desc) + `">`)
	sb.WriteString(`<meta property="og:image" content="` + e(base) + `/og/akkoord.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta name="twitter:card" content="summary_large_image">`)
	sb.WriteString(`<title>` + e(title) + `</title><style>` + plotCSS + `
.order{list-style:none;padding:0;margin:0 0 18px;display:grid;gap:4px}.order li{display:flex;gap:12px}.order b{min-width:3.2em;font-variant-numeric:tabular-nums}
h2{font:700 20px Archivo,Inter,system-ui,sans-serif;margin:22px 0 6px}.cal{display:inline-flex;align-items:center;min-height:44px;padding:0 14px;border:1px solid #d8d2ca;border-radius:8px;color:#141210;text-decoration:none;font-weight:650}
</style></head><body>`)
	sb.WriteString(`<h1 id="vnTitle">` + e(c.Listing) + `</h1><p class="sub">` + e(day))
	if c.Place != "" {
		sb.WriteString(` · ` + e(c.Place))
	}
	if v.Updated > 0 {
		sb.WriteString(` · ` + e(t.T("pub.venue.updated", "when", time.Unix(v.Updated, 0).Format("02-01-2006 15:04"))))
	}
	sb.WriteString(`</p><h2>` + e(t.T("pub.venue.order")) + `</h2><ol class="order" id="vnOrder">`)
	for _, row := range billOrder(t, c) {
		sb.WriteString(`<li><b>` + e(row[0]) + `</b><span>` + e(row[1]) + `</span></li>`)
	}
	sb.WriteString(`</ol><a class="cal" href="/optreden/` + e(key) + `/agenda.ics">` + e(t.T("pub.venue.ics")) + `</a>`)
	for _, side := range billSides(c) {
		sb.WriteString(`<section class="band" data-band="` + strconv.FormatInt(side.Band, 10) + `"><h2>` + e(side.Name))
		if side.SetStart != "" {
			sb.WriteString(` · ` + e(side.SetStart) + `–` + e(side.SetEnd))
		}
		sb.WriteString(`</h2>`)
		if len(side.Line.Brings) > 0 {
			sb.WriteString(`<p class="sub">` + e(t.T("pub.venue.brings", "what", strings.Join(bringNames(t, side.Line.Brings), ", "))) + `</p>`)
		}
		p, err := s.st.StagePlot(ctx, side.Band)
		if err == nil {
			if b, _, err := s.stageBody(ctx, side.Band, 0, p); err == nil && (len(b.Items) > 0 || len(b.Inputs) > 0 || b.Note != "") {
				sb.WriteString(plotSection(t, b))
			} else {
				sb.WriteString(`<p class="sub">` + e(t.T("pub.venue.noPlot")) + `</p>`)
			}
		}
		sb.WriteString(`</section>`)
	}
	sb.WriteString(`<p class="foot">` + e(t.T("pub.venue.foot")) + `</p>` + langSwitchHTML(t, r) + `</body></html>`)
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	io.WriteString(w, sb.String())
	return true
}

// billVenueICS: the evening as one calendar entry for the venue.
func (s *server) billVenueICS(w http.ResponseWriter, r *http.Request, key string) bool {
	v, err := s.st.BillByVenueKey(r.Context(), key)
	if err != nil {
		return false
	}
	briefHeaders(w)
	c := v.Card
	sides := billSides(c)
	end := c.Times.End
	if end == "" {
		end = sides[1].SetEnd
	}
	// One entry from the first set to the end of the evening, named as the listing.
	ev := store.Event{ID: c.ID, Day: c.Day, Part: c.Part, Kind: "optreden", Start: sides[0].SetStart, Place: c.Place, State: "bevestigd", Rev: c.Rev, UpdatedAt: v.Updated,
		Details: &store.GigDetails{LoadIn: c.Times.LoadIn, Soundcheck: c.Times.Soundcheck, Doors: c.Times.Doors, SetStart: sides[0].SetStart, SetEnd: end}}
	h := w.Header()
	h.Set("Content-Type", "text/calendar; charset=utf-8")
	h.Set("Content-Disposition", `attachment; filename="avond.ics"`)
	io.WriteString(w, icsCalendar(c.Listing, r.Host, []store.FeedBand{{Name: c.Listing, UID: "avond", Events: []store.Event{ev}}}, nil))
	return true
}

func billSides(c store.BillCard) []store.BillSide {
	if c.Times.First == "host" {
		return []store.BillSide{c.Host, c.Guest}
	}
	return []store.BillSide{c.Guest, c.Host}
}

// bringKeys: what a band may bring, as the venue page's message keys.
var bringKeys = map[string]string{"drumstel": "pub.venue.bring.drumstel", "basversterker": "pub.venue.bring.basversterker",
	"gitaarversterker": "pub.venue.bring.gitaarversterker", "pa": "pub.venue.bring.pa", "toetsen": "pub.venue.bring.toetsen",
	"monitors": "pub.venue.bring.monitors", "licht": "pub.venue.bring.licht"}

// bringNames: what a band brings, in the page's language.
func bringNames(t pubText, keys []string) []string {
	out := make([]string, 0, len(keys))
	for _, k := range keys {
		if key, ok := bringKeys[k]; ok {
			out = append(out, t.T(key))
		}
	}
	return out
}

// billOrder: the evening's running order as (time, what) rows, for the venue.
func billOrder(t pubText, c store.BillCard) [][2]string {
	var out [][2]string
	add := func(at, what string) {
		if at != "" {
			out = append(out, [2]string{at, what})
		}
	}
	sides := billSides(c)
	add(c.Times.LoadIn, t.T("pub.venue.loadIn"))
	add(c.Times.Soundcheck, t.T("pub.venue.soundcheck", "first", sides[1].Name, "then", sides[0].Name))
	add(c.Times.Doors, t.T("pub.venue.doors"))
	add(sides[0].SetStart, sides[0].Name+" · "+strconv.Itoa(sides[0].Line.SetMin)+" min")
	if c.Times.Changeover > 0 {
		add(sides[0].SetEnd, t.T("pub.venue.changeover")+" · "+strconv.Itoa(c.Times.Changeover)+" min")
	}
	add(sides[1].SetStart, sides[1].Name+" · "+strconv.Itoa(sides[1].Line.SetMin)+" min")
	add(c.Times.End, t.T("pub.venue.end"))
	return out
}

// billLiveGate: the consent of the set playing now for a stream on host
// event ev. ok false: no shared evening (the stream's own audience rules).
func (s *server) billLiveGate(ctx context.Context, ev int64) (store.BillLive, bool) {
	if ev <= 0 {
		return store.BillLive{}, false
	}
	return s.st.BillLiveFor(ctx, ev, time.Now())
}
