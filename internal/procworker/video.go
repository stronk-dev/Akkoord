package procworker

// VideoEncoders stays on the machine. Only the result of the self-check
// and the mstream capability cross the link, never device identifiers.
type VideoEncoders struct {
	Software     bool
	GPUs         []string
	SessionLimit int
}

func (v VideoEncoders) Available() bool { return v.Software || len(v.GPUs) > 0 }
