package server

import (
	"net/http"
	"strings"
)

// The fixed list of Dutch city regions (DESIGN §6.6): the one source of truth
// for band pages, the Muzikantkaart, pleinen and scene events. The app gets
// it from GET /api/regions (web/src/app/regions.ts); it keeps no copy.
// Stored values are ids; older values (pleinen stored a city name, scene
// events free text) are read through regionKey.
var regions = [][2]string{
	{"alkmaar", "Alkmaar e.o."},
	{"almere", "Almere e.o."},
	{"amersfoort", "Amersfoort e.o."},
	{"amsterdam", "Amsterdam e.o."},
	{"apeldoorn", "Apeldoorn e.o."},
	{"arnhem", "Arnhem e.o."},
	{"assen", "Assen e.o."},
	{"breda", "Breda e.o."},
	{"delft", "Delft e.o."},
	{"den-bosch", "'s-Hertogenbosch e.o."},
	{"den-haag", "Den Haag e.o."},
	{"den-helder", "Den Helder e.o."},
	{"deventer", "Deventer e.o."},
	{"dordrecht", "Dordrecht e.o."},
	{"ede", "Ede en Wageningen"},
	{"eindhoven", "Eindhoven e.o."},
	{"emmen", "Emmen e.o."},
	{"enschede", "Enschede en Twente"},
	{"gooi", "Hilversum en 't Gooi"},
	{"gouda", "Gouda e.o."},
	{"groningen", "Groningen e.o."},
	{"haarlem", "Haarlem e.o."},
	{"heerlen", "Heerlen en Parkstad"},
	{"hoorn", "Hoorn en West-Friesland"},
	{"leeuwarden", "Leeuwarden e.o."},
	{"leiden", "Leiden e.o."},
	{"lelystad", "Lelystad en Flevoland"},
	{"maastricht", "Maastricht e.o."},
	{"middelburg", "Middelburg en Walcheren"},
	{"nijmegen", "Nijmegen e.o."},
	{"roosendaal", "Roosendaal en Bergen op Zoom"},
	{"rotterdam", "Rotterdam e.o."},
	{"tilburg", "Tilburg e.o."},
	{"utrecht", "Utrecht e.o."},
	{"venlo", "Venlo en Noord-Limburg"},
	{"zaanstreek", "Zaanstreek"},
	{"zwolle", "Zwolle e.o."},
}

// regionAliases: older names that are not an id, a label or a label
// without " e.o." (pleinen stored "Den Bosch", scene events free text).
var regionAliases = map[string]string{
	"den bosch": "den-bosch", "'s-hertogenbosch": "den-bosch", "s-hertogenbosch": "den-bosch", "hilversum": "gooi", "het gooi": "gooi",
	"twente": "enschede", "wageningen": "ede", "parkstad": "heerlen", "west-friesland": "hoorn", "flevoland": "lelystad",
	"walcheren": "middelburg", "bergen op zoom": "roosendaal", "noord-limburg": "venlo", "zaandam": "zaanstreek",
}

// regionKey: the id of a region given as its id, its label, its label
// without " e.o.", a city name ("Den Haag") or an older alias; "" when it is
// none of these.
func regionKey(v string) string {
	k := strings.ToLower(strings.TrimSpace(v))
	if k == "" {
		return ""
	}
	if a, ok := regionAliases[k]; ok {
		return a
	}
	for _, r := range regions {
		l := strings.ToLower(r[1])
		if k == r[0] || k == l || k == strings.TrimSuffix(l, " e.o.") || strings.ReplaceAll(k, " ", "-") == r[0] {
			return r[0]
		}
	}
	return ""
}

// regionShort: a region's label without " e.o." ("Utrecht"), e.g. a regional
// plein's default title.
func regionShort(id string) string { return strings.TrimSuffix(regionName(id), " e.o.") }

// shownRegion: a stored region as the app shows it: (id, label) for a list
// region, (the stored text, the same) for an older free text that is none.
func shownRegion(v string) (string, string) {
	if k := regionKey(v); k != "" {
		return k, regionName(k)
	}
	return v, v
}

// regionList: the list as the app reads it.
func regionList() []map[string]string {
	out := make([]map[string]string, len(regions))
	for i, r := range regions {
		out[i] = map[string]string{"id": r[0], "name": r[1]}
	}
	return out
}

// getRegions: GET /api/regions, the list (static; no sign-in needed: the
// public band page and the signed-out landing may show a region too).
func (s *server) getRegions(w http.ResponseWriter, r *http.Request) {
	writeJSON(w, http.StatusOK, regionList())
}

// regionName is the label of a valid region id ("" otherwise).
func regionName(id string) string {
	for _, r := range regions {
		if r[0] == id {
			return r[1]
		}
	}
	return ""
}
