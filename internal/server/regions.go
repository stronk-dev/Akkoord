package server

// The fixed list of Dutch city regions for band pages and the Muzikantkaart
// (DESIGN §6.6). web/src/app/regions.ts holds the same list (TestRegionsInStep).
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

// regionName is the label of a valid region id ("" otherwise).
func regionName(id string) string {
	for _, r := range regions {
		if r[0] == id {
			return r[1]
		}
	}
	return ""
}
