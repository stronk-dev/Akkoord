// Package transfer describes a closed, offline band preview. No target,
// persistence operations, access grants or credentials belong in this model.
package transfer

const (
	format  = "akkoord-band-bundle"
	version = 2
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
	Assets    []asset    `json:"assets"`
	Omitted   omissions  `json:"omitted"`
	Blocked   conflicts  `json:"blocked"`
}

type person struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	Tier string `json:"tier"`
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
}

type revision struct {
	ID     int64 `json:"id"`
	Song   int64 `json:"song"`
	Parent int64 `json:"parent,omitempty"`
	Author int64 `json:"author"`
	File   blob  `json:"file"`
}
type setlist struct {
	ID    int64  `json:"id"`
	Name  string `json:"name"`
	Items []slot `json:"items"`
}
type slot struct {
	Song    int64 `json:"song"`
	Version int64 `json:"version,omitempty"`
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
