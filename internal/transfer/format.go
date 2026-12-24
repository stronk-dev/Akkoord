// Package transfer describes a closed band bundle: an offline preview
// (preview-band) and an import into a new, isolated workspace (import-band).
// No access grants or credentials belong in this model: there is no field
// for an account, session, passkey, token, code or key, and the compact
// encoding check rejects any unknown key.
package transfer

// Version 3 added grips, grip snapshots, ink, roles, revision kinds and set
// details (V06). Version 4 adds what a recording, photo or video is: its
// night, name, times, links and a recording's edit document (V07). Version
// 5 carries the rest of the band (V13): events and availability, agreements,
// tags, song refs and roles, the played log, gear, recording history,
// comments and ratings, night settings, what was shared (never a token) and
// the band page switched off. Older versions would lose band data silently;
// they are rejected like v1.
const (
	format  = "akkoord-band-bundle"
	version = 5
)

// IDs are local to this one band graph. Zero is reserved for absent optional
// edges. File paths and hashes describe the delivered bytes, never the upload.
type manifest struct {
	Format    string     `json:"format"`
	Version   int        `json:"version"`
	Schema    int        `json:"schema"`
	Band      string     `json:"band"`
	People    []person   `json:"people"`
	Songs     []song     `json:"songs"`
	Revisions []revision `json:"revisions"`
	Setlists  []setlist  `json:"setlists"`
	Grips     []grip     `json:"grips"`
	Snapshots []snapshot `json:"snapshots"`
	Ink       []ink      `json:"ink"`
	Assets    []asset    `json:"assets"`
	// V13: the rest of the band.
	Series     []series    `json:"series"`
	Events     []event     `json:"events"`
	Available  []answer    `json:"availability"`
	Agreements []agreement `json:"agreements"`
	Refs       []songRef   `json:"song_refs"`
	Roles      []songRoles `json:"song_roles"`
	Played     []playedDay `json:"played"`
	Gear       []gearItem  `json:"gear"`
	Comments   []thread    `json:"comments"`
	Ratings    []rating    `json:"ratings"`
	Nights     []night     `json:"nights"`
	Shares     []share     `json:"shares"`
	Settings   settings    `json:"settings"`
	Own        []own       `json:"own,omitempty"`
	Omitted    omissions   `json:"omitted"`
	Blocked    conflicts   `json:"blocked"`
}

// A person becomes an unclaimed seat on the target. Equal names stay two
// seats; only an explicit claim on the target binds an account (V05).
type person struct {
	ID         int64  `json:"id"`
	Name       string `json:"name"`
	Tier       string `json:"tier"`
	Instrument string `json:"instrument,omitempty"`
	Roles      []role `json:"roles,omitempty"`
}

type role struct {
	Role  string `json:"role"`
	Usual bool   `json:"usual"`
}

type song struct {
	ID          int64  `json:"id"`
	Title       string `json:"title"`
	Head        int64  `json:"head"`
	VersionOf   int64  `json:"version_of,omitempty"`
	VersionName string `json:"version_name,omitempty"`
	BandRow     int64  `json:"band_row,omitempty"`
	ForkRow     int64  `json:"fork_row,omitempty"`
	ForkRev     int64  `json:"fork_rev,omitempty"`
	Old         bool   `json:"old,omitempty"`   // under Oude versies
	Grips       int64  `json:"grips,omitempty"` // the arrangement's band grips
	Status      string `json:"status"`
	Tags        []tag  `json:"tags,omitempty"` // a root's tags (V13)
	// Reserve: the root is on the band's Achter de hand list (W74): when, and
	// by whom (a person's bundle id, 0 when they left).
	Reserve *reserveMark `json:"reserve,omitempty"`
}

type reserveMark struct {
	At int64 `json:"at"`
	By int64 `json:"by,omitempty"`
}

type tag struct {
	Name string `json:"name"`
	At   int64  `json:"at"`
}

// A revision is a full snapshot (rule 4). Sheet names the grips snapshot
// saved with it (0: none). At is its unix time, kept for the history.
type revision struct {
	ID     int64  `json:"id"`
	Song   int64  `json:"song"`
	Parent int64  `json:"parent,omitempty"`
	Author int64  `json:"author"`
	Kind   string `json:"kind"`
	Label  string `json:"label,omitempty"`
	At     int64  `json:"at"`
	Sheet  int64  `json:"sheet,omitempty"`
	File   blob   `json:"file"`
}
type setlist struct {
	ID    int64  `json:"id"`
	Name  string `json:"name"`
	Date  string `json:"date,omitempty"`
	Place string `json:"place,omitempty"`
	Items []slot `json:"items"`
}

// A slot names a song root, or is a break (no song). Capo and BPM keep the
// set body's distinction between "not set" and an explicit value (V08).
type slot struct {
	Song      int64  `json:"song,omitempty"`
	Version   int64  `json:"version,omitempty"`
	Break     bool   `json:"break,omitempty"`
	Join      bool   `json:"join,omitempty"`
	Medley    string `json:"medley,omitempty"`
	Note      string `json:"note,omitempty"`
	Transpose int    `json:"transpose,omitempty"`
	Capo      *int   `json:"capo,omitempty"` // nil: the song's own capo; 0: none (the set body's own rule)
	BPM       *int   `json:"bpm,omitempty"`  // nil: the version's tempo
}

// Band grips of one arrangement (Song) or of the band (Song 0). Personal
// grip sets are personal material and never travel in a band bundle.
type grip struct {
	ID   int64  `json:"id"`
	Song int64  `json:"song,omitempty"`
	Name string `json:"name"`
	File blob   `json:"file"`
}

// A grips snapshot saved with one or more revisions.
type snapshot struct {
	ID   int64 `json:"id"`
	File blob  `json:"file"`
}

// One shared ink layer on a song: Layer 0 is the band's, otherwise a
// person's. Private ink stays with its owner.
type ink struct {
	ID        int64 `json:"id"`
	Song      int64 `json:"song"`
	Layer     int64 `json:"layer"`
	UpdatedBy int64 `json:"updated_by,omitempty"`
	At        int64 `json:"at"`
	File      blob  `json:"file"`
}

// An asset is something the band shared: a PDF on a song (attachment), a
// recording, a photo or a video. Only scope "band" exists: private rounds,
// unshared media and personal material stay with their owner (V05).
type asset struct {
	ID    int64      `json:"id"`
	Kind  string     `json:"kind"`  // attachment, recording, photo, video
	Owner int64      `json:"owner"` // the person who uploaded it
	Scope string     `json:"scope"` // band only
	Song  int64      `json:"song,omitempty"`
	Name  string     `json:"name,omitempty"`
	At    int64      `json:"at"`              // unix s: uploaded, and shared with the band
	Day   string     `json:"day,omitempty"`   // the night: recording, photo (required), video
	Part  string     `json:"part,omitempty"`  // middag, avond
	Taken int64      `json:"taken,omitempty"` // photo, video: capture time, unix ms
	Event int64      `json:"event,omitempty"` // recording, photo, video: the planned night it belongs to (V13)
	Rec   *recDetail `json:"rec,omitempty"`   // recordings only
	File  blob       `json:"file"`
}

// own is personal material a member took along by their own consent (V14):
// a private recording, a personal grip collectie or their private pen on a
// song. It is the person's alone: the target holds it for their seat and
// shows it to nobody until that seat's claim is settled. Ordered by person,
// then kind (recording, grips, ink), then the source's order.
type own struct {
	ID     int64      `json:"id"`
	Person int64      `json:"person"`
	Kind   string     `json:"kind"`           // recording, grips, ink
	Song   int64      `json:"song,omitempty"` // ink: the song; recording: a song root
	Name   string     `json:"name,omitempty"` // recording, grips
	At     int64      `json:"at"`
	Day    string     `json:"day,omitempty"` // recording: the night
	Part   string     `json:"part,omitempty"`
	Rec    *recDetail `json:"rec,omitempty"` // recordings only: no set, take or aanhang
	File   blob       `json:"file"`
}

// recDetail is a recording's own data and its edit document. Derived files
// (peaks, proxies, listening copies, parts) never travel.
type recDetail struct {
	Kind          string    `json:"kind"`  // session, home, original, backing, karaoke, stem
	State         string    `json:"state"` // draft, published
	Origin        string    `json:"origin,omitempty"`
	Version       int64     `json:"version,omitempty"` // with the asset's song
	Setlist       int64     `json:"setlist,omitempty"`
	Duration      float64   `json:"duration"`
	Gain          float64   `json:"gain,omitempty"`
	Norm          bool      `json:"norm,omitempty"`
	Chapters      []chapter `json:"chapters"`
	Skips         []span    `json:"skips"`
	Take          bool      `json:"take,omitempty"`           // a published take
	Source        int64     `json:"source,omitempty"`         // the recording it was cut from (0: stayed behind)
	SourceChapter string    `json:"source_chapter,omitempty"` // and that chapter's id
	StemGroup     string    `json:"stem_group,omitempty"`
	StemLabel     string    `json:"stem_label,omitempty"`
	OwnWork       bool      `json:"own_work,omitempty"`
	Aanhang       bool      `json:"aanhang,omitempty"` // a published take marked for aanhang
	Kept          bool      `json:"kept,omitempty"`
	History       []recEdit `json:"history,omitempty"` // edits the band saw, oldest first (V13)
}

// A chapter of a recording, with its markers. Song is a song root of the
// bundle, Version one of its versions, Item an index into the recording's set.
type chapter struct {
	ID      string  `json:"id"`
	Start   float64 `json:"start"`
	End     float64 `json:"end"`
	Title   string  `json:"title"`
	Song    int64   `json:"song,omitempty"`
	Version int64   `json:"version,omitempty"`
	Item    *int    `json:"item,omitempty"`
	Marks   []mark  `json:"marks,omitempty"`
	Gain    float64 `json:"gain,omitempty"`
	Omit    bool    `json:"omit,omitempty"`
	Keep    bool    `json:"keep,omitempty"`
}

type mark struct {
	T     float64 `json:"t"`
	Label string  `json:"label"`
}

type span struct {
	Start float64 `json:"start"`
	End   float64 `json:"end"`
}

type blob struct {
	Path   string `json:"path"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
}

// These are counts asserted by the source. Never infer consent or a complete
// revocation history from them. A deleted share may leave no historical row.
type omissions struct {
	PrivateRecordings int64 `json:"private_recordings"`
	UnsharedMedia     int64 `json:"unshared_media"`
	Personal          int64 `json:"personal"`
	CrossBand         int64 `json:"cross_band"`
	ActiveLinks       int64 `json:"active_links"`
	KnownRevoked      int64 `json:"known_revoked"`
	Derived           int64 `json:"derived"`
	ReadState         int64 `json:"read_state"`
	Unlinked          int64 `json:"left_out"`        // V13: rows whose object or person stayed behind
	PublicSurfaces    int64 `json:"public_surfaces"` // V13: public things that stay behind or travel switched off
}
type conflicts struct {
	Missing     int64 `json:"missing"`
	Unsupported int64 `json:"unsupported"`
	Departures  int64 `json:"departures"`
	Reclaims    int64 `json:"reclaims"`
	Closures    int64 `json:"closures"`
	TierChanges int64 `json:"tier_changes"`
	Uploads     int64 `json:"uploads"`
	Jobs        int64 `json:"jobs"`
}
