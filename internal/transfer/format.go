// Package transfer describes a closed band bundle: an offline preview
// (preview-band) and an import into a new, isolated workspace (import-band).
// No access grants or credentials belong in this model: there is no field
// for an account, session, passkey, token, code or key, and the compact
// encoding check rejects any unknown key.
package transfer

// Version 3 adds grips, grip snapshots, ink, roles, revision kinds and set
// details (V06). Version 2 lacked them, so an import from it would lose band
// data silently; it is rejected like v1.
const (
	format  = "akkoord-band-bundle"
	version = 3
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
	Omitted   omissions  `json:"omitted"`
	Blocked   conflicts  `json:"blocked"`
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

// A slot names a song root, or is a break (no song).
type slot struct {
	Song      int64  `json:"song,omitempty"`
	Version   int64  `json:"version,omitempty"`
	Break     bool   `json:"break,omitempty"`
	Join      bool   `json:"join,omitempty"`
	Medley    string `json:"medley,omitempty"`
	Note      string `json:"note,omitempty"`
	Transpose int    `json:"transpose,omitempty"`
	Capo      int    `json:"capo,omitempty"`
	BPM       int    `json:"bpm,omitempty"`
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
type asset struct {
	ID    int64  `json:"id"`
	Kind  string `json:"kind"` // attachment, recording, photo, video
	Owner int64  `json:"owner"`
	Scope string `json:"scope"`          // band only
	Song  int64  `json:"song,omitempty"` // required for attachments
	File  blob   `json:"file"`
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
