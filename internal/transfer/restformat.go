package transfer

// The rest of the band (V13, format v5). Every reference is a bundle id of
// this manifest. Nothing here can hold an account, a token, a hash, a code
// or a key: what was shared travels as an intent that grants nothing.

// A series of planned nights (weekly or monthly on a weekday).
type series struct {
	ID      int64  `json:"id"`
	Anchor  string `json:"anchor"`
	Cadence string `json:"cadence"`
	Count   int    `json:"count"`
}

// An event of the band's agenda: a rehearsal, gig or studio day, in any state.
type event struct {
	ID      int64        `json:"id"`
	Day     string       `json:"day"`
	Part    string       `json:"part"`
	Kind    string       `json:"kind"`
	State   string       `json:"state"`
	Start   string       `json:"start,omitempty"`
	Place   string       `json:"place,omitempty"`
	Venue   string       `json:"venue,omitempty"`
	City    string       `json:"city,omitempty"`
	Host    string       `json:"host,omitempty"`
	Note    string       `json:"note,omitempty"`
	Details eventDetails `json:"details"`
	Setlist int64        `json:"setlist,omitempty"`
	Series  int64        `json:"series,omitempty"`
	By      int64        `json:"by,omitempty"`
	At      int64        `json:"at"`
	Lineup  []lineupSlot `json:"lineup,omitempty"`
}

// eventDetails is the draaiboek (store.GigDetails) without the read-only
// set end, which comes from a venue agreement that stays behind.
type eventDetails struct {
	LoadIn     string `json:"load_in,omitempty"`
	Soundcheck string `json:"soundcheck,omitempty"`
	Doors      string `json:"doors,omitempty"`
	SetStart   string `json:"set_start,omitempty"`
	Curfew     string `json:"curfew,omitempty"`
	Contact    string `json:"contact,omitempty"`
	Phone      string `json:"phone,omitempty"`
	Address    string `json:"address,omitempty"`
	Parking    string `json:"parking,omitempty"`
	Catering   string `json:"catering,omitempty"`
	Notes      string `json:"notes,omitempty"`
}

type lineupSlot struct {
	Role   string `json:"role,omitempty"`
	Person int64  `json:"person,omitempty"`
	Lead   bool   `json:"lead,omitempty"`
	Own    bool   `json:"own"`
}

// One person's answer for one night.
type answer struct {
	Person int64  `json:"person"`
	Day    string `json:"day"`
	Part   string `json:"part"`
	Answer string `json:"answer"`
	Weekly bool   `json:"weekly,omitempty"`
	At     int64  `json:"at"`
	Seen   int64  `json:"seen"`
	By     int64  `json:"by,omitempty"` // who gave it on their behalf
}

// A version of the band's agreements (afspraken) with its votes.
type agreement struct {
	ID       int64  `json:"id"`
	Version  int64  `json:"version"`
	Body     string `json:"body"`
	By       int64  `json:"by,omitempty"`
	At       int64  `json:"at"`                 // unix ms
	Accepted int64  `json:"accepted,omitempty"` // unix ms
	Votes    []vote `json:"votes,omitempty"`
}

type vote struct {
	Person int64  `json:"person"`
	Choice string `json:"choice"`
	At     int64  `json:"at"`
}

// The reference recording of a song root.
type songRef struct {
	Song      int64  `json:"song"`
	Recording int64  `json:"recording"`
	Version   int64  `json:"version,omitempty"`
	Chapter   string `json:"chapter,omitempty"`
	By        int64  `json:"by,omitempty"`
	At        int64  `json:"at"`
}

// One revision of who plays what (Bezetting), oldest first.
type songRoles struct {
	Song    int64      `json:"song"`
	Version int64      `json:"version,omitempty"`
	Setlist int64      `json:"setlist,omitempty"`
	Event   int64      `json:"event,omitempty"`
	Author  int64      `json:"author,omitempty"`
	Part    string     `json:"part"`
	Retired bool       `json:"retired,omitempty"`
	At      int64      `json:"at"`
	Parts   []rolePart `json:"parts"`
}

type rolePart struct {
	OwnPart    *bool        `json:"own_part,omitempty"`
	Name       string       `json:"name"` // the part's own identifier in the app
	Label      string       `json:"label"`
	Instrument string       `json:"instrument"`
	Cue        string       `json:"cue,omitempty"`
	State      string       `json:"state"`
	Players    []rolePlayer `json:"players"`
	Source     string       `json:"source,omitempty"`
	Review     bool         `json:"review,omitempty"`
}

type rolePlayer struct {
	Person int64 `json:"person"`
	Offer  bool  `json:"offer,omitempty"`
}

// One entry of the played log with its frozen song lines.
type playedDay struct {
	ID      int64        `json:"id"`
	Day     string       `json:"day"`
	Kind    string       `json:"kind"`
	Place   string       `json:"place,omitempty"`
	Note    string       `json:"note,omitempty"`
	Setlist int64        `json:"setlist,omitempty"`
	SetName string       `json:"set_name,omitempty"`
	Event   int64        `json:"event,omitempty"`
	By      int64        `json:"by,omitempty"`
	At      int64        `json:"at"`
	Auto    bool         `json:"auto,omitempty"`
	Songs   []playedSong `json:"songs"`
}

type playedSong struct {
	Song      int64  `json:"song,omitempty"` // 0: the song stayed behind; the frozen line remains
	Version   int64  `json:"version,omitempty"`
	Revision  int64  `json:"revision,omitempty"`
	Title     string `json:"title"`
	Artist    string `json:"artist,omitempty"`
	Tonic     string `json:"tonic,omitempty"` // the song's key then
	Transpose int    `json:"transpose,omitempty"`
	Capo      *int   `json:"capo,omitempty"`
	Note      string `json:"note,omitempty"`
	Energy    string `json:"energy,omitempty"`
	Segue     string `json:"segue,omitempty"`
}

// A piece of gear of the band's inventory with its loans.
type gearItem struct {
	ID       int64  `json:"id"`
	Name     string `json:"name"`
	Band     bool   `json:"band"` // owned by the band, else by its keeper
	Keeper   int64  `json:"keeper,omitempty"`
	Archived bool   `json:"archived,omitempty"`
	Loans    []loan `json:"loans,omitempty"`
}

type loan struct {
	Borrower int64  `json:"borrower,omitempty"`
	First    string `json:"first"`
	Last     string `json:"last"`
	State    string `json:"state"`
	At       int64  `json:"at"`
}

// One saved edit of a recording that the band saw (never a private draft).
type recEdit struct {
	Rev      int64     `json:"rev"`
	Author   int64     `json:"author,omitempty"`
	At       int64     `json:"at"`
	Chapters []chapter `json:"chapters"`
	Skips    []span    `json:"skips"`
	Cuts     []span    `json:"cuts"`
	Gain     float64   `json:"gain"`
	Norm     bool      `json:"norm"`
	Duration float64   `json:"duration"`
}

// The discussion under a recording.
type thread struct {
	ID        int64     `json:"id"`
	Recording int64     `json:"recording"`
	Scope     string    `json:"scope"` // band, internal
	Title     string    `json:"title"`
	Song      int64     `json:"song,omitempty"`
	Version   int64     `json:"version,omitempty"`
	Section   string    `json:"section,omitempty"`
	By        int64     `json:"by,omitempty"`
	At        int64     `json:"at"`   // unix ms
	Last      int64     `json:"last"` // unix ms
	Archived  int64     `json:"archived,omitempty"`
	Messages  []message `json:"messages"`
}

type message struct {
	ID      int64    `json:"id"`
	Parent  int64    `json:"parent,omitempty"`
	Author  int64    `json:"author,omitempty"`
	Body    string   `json:"body"`
	Pos     *float64 `json:"pos,omitempty"` // ms into the recording
	End     *float64 `json:"end,omitempty"`
	Section string   `json:"section,omitempty"`
	At      int64    `json:"at"` // unix ms
	Edited  int64    `json:"edited,omitempty"`
	AsBand  bool     `json:"as_band,omitempty"`
}

// One saved rating of a take: a chapter of an original recording.
type rating struct {
	Recording int64  `json:"recording"`
	Chapter   string `json:"chapter"`
	Person    int64  `json:"person"`
	Rev       int64  `json:"rev"`
	Rating    int    `json:"rating"`
	Note      string `json:"note,omitempty"`
	Propose   bool   `json:"propose,omitempty"`
	At        int64  `json:"at"`
}

// A night's settings: the aanhang tick, the cover photo and the archive
// mark. Loose marks a losse opname (a night without an afspraak) that has
// content; Merged is the afspraak it was added to (Bij een afspraak zetten,
// S96). A bundle without any Loose entry comes from before nights, and its
// loose nights are grouped as the nights migration grouped them.
type night struct {
	Day        string `json:"day"`
	Part       string `json:"part,omitempty"`
	Event      int64  `json:"event,omitempty"`
	Aanhang    bool   `json:"aanhang,omitempty"`
	AanhangBy  int64  `json:"aanhang_by,omitempty"`
	AanhangAt  int64  `json:"aanhang_at,omitempty"`
	Cover      int64  `json:"cover,omitempty"`
	CoverBy    int64  `json:"cover_by,omitempty"`
	CoverAt    int64  `json:"cover_at,omitempty"`
	Archived   bool   `json:"archived,omitempty"`
	ArchivedBy int64  `json:"archived_by,omitempty"`
	ArchivedAt int64  `json:"archived_at,omitempty"`
	Loose      bool   `json:"loose,omitempty"`
	Merged     int64  `json:"merged,omitempty"`
}

// What was shared, never the token: a lid shares it again on the target.
type share struct {
	Kind     string      `json:"kind"` // song, grips, setlist, lesbrief, gigbrief, podiumplan, kijklink
	Song     int64       `json:"song,omitempty"`
	Version  int64       `json:"version,omitempty"`
	Setlist  int64       `json:"setlist,omitempty"`
	Grips    int64       `json:"grips,omitempty"`
	Event    int64       `json:"event,omitempty"`
	Audience string      `json:"audience,omitempty"` // view, edit, public-scat for a song, grips or set
	Until    int64       `json:"until,omitempty"`    // unix s
	By       int64       `json:"by,omitempty"`
	At       int64       `json:"at"`
	Detail   shareDetail `json:"detail"`
}

type shareDetail struct {
	Times  string   `json:"times,omitempty"` // lesbrief
	Place  string   `json:"place,omitempty"`
	Scat   bool     `json:"scat,omitempty"`
	Show   []string `json:"show,omitempty"`   // gig brief: contact, plot, setlist, catering
	Person int64    `json:"person,omitempty"` // gig brief for a member
	Role   string   `json:"role,omitempty"`
	Label  string   `json:"label,omitempty"` // kijklink
	Term   string   `json:"term,omitempty"`
}

// Band settings. The public page travels switched off.
type settings struct {
	Bio      string    `json:"bio,omitempty"`
	Required []string  `json:"required,omitempty"` // roles every line-up needs
	Page     *bandPage `json:"page,omitempty"`
}

type bandPage struct {
	Region    string   `json:"region,omitempty"`
	Genres    []string `json:"genres"`
	Web       bandWeb  `json:"web"`
	Bio       bool     `json:"bio"`
	ShowWeb   bool     `json:"show_web"`
	Logo      bool     `json:"logo"`
	Gigs      bool     `json:"gigs"`
	Takes     bool     `json:"takes"`
	Indexable bool     `json:"indexable"`
	Ask       bool     `json:"ask"`
	Follow    bool     `json:"follow"`
	Photos    bool     `json:"photos"`
}

type bandWeb struct {
	Spotify   string `json:"spotify,omitempty"`
	Bandcamp  string `json:"bandcamp,omitempty"`
	YouTube   string `json:"youtube,omitempty"`
	Instagram string `json:"instagram,omitempty"`
	Website   string `json:"website,omitempty"`
}
