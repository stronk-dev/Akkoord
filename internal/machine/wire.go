package machine

// EnrollRequest is the one call a peer without a client certificate may
// make: the code's secret and a CSR for the key the machine just made.
type EnrollRequest struct {
	Secret []byte `json:"secret"`
	CSR    []byte `json:"csr"`
	Offers Offers `json:"offers"`
}

// EnrollReply carries the machine's id, its name (chosen with the code),
// its certificate and the CA, both PEM.
type EnrollReply struct {
	ID   string `json:"id"`
	Name string `json:"name"`
	Cert string `json:"cert"`
	CA   string `json:"ca"`
}

// Offers is what a machine can do, probed or configured on its host. The
// app keeps the last report; duties (what it does) are the app's choice.
// Unknown fields are ignored, so newer machines can report more.
type Offers struct {
	Version    string         `json:"version"`
	Protocols  map[string]int `json:"protocols,omitempty"`
	OS         string         `json:"os,omitempty"`
	Arch       string         `json:"arch,omitempty"`
	CPUs       int            `json:"cpus,omitempty"`
	Pools      []Pool         `json:"pools"`
	Spaces     []Space        `json:"spaces,omitempty"`
	Folders    []FolderStatus `json:"folders,omitempty"`
	Processing Processing     `json:"processing"`
	// Ready: a GPU host's readiness (Beheer → Machines → Details). nil on a
	// machine that is no GPU host and has no Partijen runtime, and on
	// older machines.
	Ready *Ready `json:"ready,omitempty"`
}

// Ready is what the GPU journey needs to see, measured on the machine and
// refreshed while it is linked: the NVIDIA driver and the CUDA it supports,
// per card the free NVENC sessions and why video or Partijen would wait now,
// and which Partijen models are in place. Operational data only: no card
// UUIDs, processes, paths or anything of a band.
type Ready struct {
	At int64 `json:"at"`
	// NVIDIA: ok, missing (no nvidia-smi: no driver, or a container
	// started without --gpus all), failed (it did not answer), off
	// (-devices cpu).
	NVIDIA     string      `json:"nvidia"`
	Driver     string      `json:"driver,omitempty"`
	CUDA       string      `json:"cuda,omitempty"`
	NVENCLimit int         `json:"nvenc_limit,omitempty"`
	GPUs       []ReadyGPU  `json:"gpus"`
	Parts      *ReadyParts `json:"parts,omitempty"`
}

// ReadyGPU is one card. NVENCUsed -1: the driver does not count sessions.
// Video and Parts are the yield reasons ("" can start now).
type ReadyGPU struct {
	Index     int    `json:"index"`
	Name      string `json:"name,omitempty"`
	Busy      int    `json:"busy"`
	Encode    int    `json:"encode"`
	Decode    int    `json:"decode"`
	Free      int    `json:"free"` // MiB
	NVENCUsed int    `json:"nvenc_used"`
	Video     string `json:"video"`
	Parts     string `json:"parts"`
}

// ReadyParts: the Partijen runtime on this host (script, interpreter, the
// model files by name).
type ReadyParts struct {
	Script bool         `json:"script"`
	Python bool         `json:"python"`
	Models []ReadyModel `json:"models"`
}

// ReadyModel is one separator model file and whether it is in place.
type ReadyModel struct {
	Name string `json:"name"`
	OK   bool   `json:"ok"`
}

// Pool is a folder the host made available (-store, -catalogue). Beheer
// never sends a path; the host chooses it.
type Pool struct {
	Managed bool     `json:"managed,omitempty"`
	ID      string   `json:"id"`
	Classes []string `json:"classes"`
	Path    string   `json:"path"`
	Free    uint64   `json:"free"`
	Total   uint64   `json:"total"`
	OK      bool     `json:"ok"`
	Reason  string   `json:"reason,omitempty"`
}

// Processing: the job kinds the self-check passed, after the host's own
// restriction (-kinds), and the checks behind them.
type Processing struct {
	Kinds      []string `json:"kinds"`
	Restricted bool     `json:"restricted,omitempty"`
	Checks     []Check  `json:"checks"`
}

// Check is one self-check result with a short fixed reason code.
type Check struct {
	Name   string `json:"name"`
	OK     bool   `json:"ok"`
	Reason string `json:"reason,omitempty"`
}

// ControlReply answers a heartbeat with the machine's duties (subjects
// such as "class:recordings" or "job:peaks"); a machine never acts on its
// own idea of its duties. Vault is the id its store must carry while it
// holds recordings; Backups the id its backups folder must carry while it
// holds database backups. Addrs are the addresses a new join code would
// carry: a linked machine follows a changed address for machines with
// them, under the same CA pin (an older machine ignores the field).
type ControlReply struct {
	ID        string   `json:"id"`
	Name      string   `json:"name"`
	Duties    []string `json:"duties"`
	Vault     string   `json:"vault,omitempty"`
	Backups   string   `json:"backups,omitempty"`
	Renew     bool     `json:"renew"`
	Folders   []Folder `json:"folders,omitempty"`
	Heartbeat int      `json:"heartbeat_s"`
	Addrs     []string `json:"addrs,omitempty"`
}

// RenewRequest asks for a new certificate for a fresh key.
type RenewRequest struct {
	CSR []byte `json:"csr"`
}

// RenewReply is the new certificate, PEM.
type RenewReply struct {
	Cert string `json:"cert"`
}
