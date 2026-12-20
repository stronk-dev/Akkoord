package store

import "testing"

// A band's view of the agreement card: money only on its own line, the
// change note of another line without its money parts, its own total and
// cancellation cost (band leader's decision, 20 Dec 2026).
func TestEveningCardForBand(t *testing.T) {
	c := EveningCard{Total: 61000, CancelCost: []string{"A: a", "B: b", "Geluid: c"}, Lines: []CardLine{
		{ID: 1, Party: "band", Band: 10, Label: "A", SetStart: "20:00", Fee: 40000, FeeNote: "4 × €100", VAT: "21%", Due: "A: a", Changed: "Gage €300,00 → €400,00"},
		{ID: 2, Party: "band", Band: 20, Label: "B", SetStart: "22:00", Fee: 6000, FeeNote: "drank", VAT: "0%", FeeForm: "ja", PayStatus: "betaald", Due: "B: b", Changed: "Begin 21:30 → 22:00; Gage €50,00 → €60,00; Gage-afspraak – → drank; Btw – → 0%; Gageverklaring – → ja", CancelReason: "ziek"},
		{ID: 3, Party: "productie", Label: "Geluid", Fee: 15000, Included: "PA", Due: "Geluid: c"},
		{ID: 4, Party: "organisator", Label: "Café"},
	}}
	v := c.ForBand(10)
	if !v.OwnOnly || v.Total != 40000 || len(v.CancelCost) != 1 || v.CancelCost[0] != "A: a" {
		t.Fatalf("own view: %+v", v)
	}
	a, b, p := v.Lines[0], v.Lines[1], v.Lines[2]
	if a.FeeHidden || a.Fee != 40000 || a.FeeNote != "4 × €100" || a.Changed == "" {
		t.Fatalf("own line: %+v", a)
	}
	if !b.FeeHidden || b.Fee != 0 || b.FeeNote != "" || b.VAT != "" || b.FeeForm != "" || b.PayStatus != "" || b.Due != "" || b.CancelReason != "" ||
		b.Changed != "Begin 21:30 → 22:00" || b.SetStart != "22:00" || b.Label != "B" {
		t.Fatalf("other band: %+v", b)
	}
	if !p.FeeHidden || p.Fee != 0 || p.Included != "PA" {
		t.Fatalf("production: %+v", p)
	}
	if c.Lines[1].Fee != 6000 || c.Total != 61000 {
		t.Fatal("ForBand changed the full card")
	}
}
