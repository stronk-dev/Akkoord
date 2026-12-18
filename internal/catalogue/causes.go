package catalogue

import (
	"archive/tar"
	"archive/zip"
	"compress/bzip2"
	"context"
	"encoding/csv"
	"errors"
	"fmt"
	"strings"
	"syscall"
	"time"

	"github.com/stronk-dev/akkoord/internal/netcheck"
)

// Causes a build stops for, besides the network causes of netcheck.
const (
	causeSpace       = "space"
	causeStalled     = "stalled"
	causePolicy      = "policy"
	causeInterrupted = "interrupted"
	causeChecksum    = "checksum"
	causeFormat      = "format"
)

var (
	errStalled  = errors.New("catalogue build made no progress")
	errPolicy   = errors.New("catalogue policy changed")
	errLowDisk  = errors.New("free disk fell below 1 GiB")
	errChecksum = errors.New("catalogue checksum mismatch")
	errFormat   = errors.New("unexpected dataset format")
	errBusy     = errors.New("catalogue writer busy")
	// errSpace is kept for callers that test for the admission refusal.
	errSpace = errors.New("insufficient free disk or free space unknown")
)

// spaceError is the admission refusal with its numbers.
type spaceError struct {
	need, others, free uint64
	known              bool
}

func (e *spaceError) Error() string {
	return fmt.Sprintf("%s: need %d (+%d for concurrent builds), free %d", errSpace, e.need, e.others, e.free)
}
func (e *spaceError) Unwrap() error { return errSpace }

func formatError(msg string) error { return fmt.Errorf("%w: %s", errFormat, msg) }

var phaseNames = map[string]string{
	"resolve": "controleren van de release", "verify": "controleren van de download", "download": "downloaden",
	"import": "importeren", "merge": "samenvoegen", "index": "indexeren", "install": "installeren",
}

func gb(n uint64) string {
	return strings.Replace(fmt.Sprintf("%.1f GB", float64(n)/1e9), ".", ",", 1)
}

// explain turns a build error into a cause, the host it concerns and a
// Dutch sentence for Beheer. The raw error goes to the log only.
func explain(err error, phase string, stall time.Duration) (cause, host, text string) {
	var se *spaceError
	var structural bzip2.StructuralError
	var parse *csv.ParseError
	switch {
	case errors.As(err, &se):
		if !se.known {
			return causeSpace, "", "Vrije ruimte onbekend, dus de download start niet."
		}
		extra := ""
		if se.others > 0 {
			extra = " (plus " + gb(se.others) + " voor andere catalogusdownloads die nu lopen)"
		}
		return causeSpace, "", "Onvoldoende vrije ruimte: nodig " + gb(se.need) + extra + ", vrij " + gb(se.free) + "."
	case errors.Is(err, errLowDisk), errors.Is(err, syscall.ENOSPC), err != nil && strings.Contains(err.Error(), "disk is full"):
		return causeSpace, "", "Gestopt: de schijf liep vol (minder dan 1 GB vrij). Maak ruimte vrij; de volgende poging gaat verder."
	case errors.Is(err, errStalled):
		return causeStalled, "", fmt.Sprintf("Gestopt tijdens %s: %s lang geen nieuwe bytes of regels. De volgende poging gaat verder waar hij was.", phaseNames[phase], minutes(stall))
	case errors.Is(err, errPolicy):
		return causePolicy, "", "Gestopt: de instellingen voor deze bron veranderden tijdens het bijwerken."
	case errors.Is(err, context.Canceled):
		switch phase {
		case "", "resolve", "verify", "download":
			return causeInterrupted, "", "Onderbroken door een herstart. De volgende poging gaat verder met de download."
		}
		return causeInterrupted, "", "Onderbroken door een herstart tijdens " + phaseNames[phase] + ". De download blijft staan; de volgende poging begint het " + phaseNames[phase] + " opnieuw."
	case errors.Is(err, errChecksum):
		return causeChecksum, "", "Download beschadigd (controlesom klopt niet). De volgende poging begint opnieuw."
	case errors.Is(err, errFormat), errors.As(err, &structural), errors.As(err, &parse),
		errors.Is(err, tar.ErrHeader), errors.Is(err, zip.ErrFormat):
		return causeFormat, "", "Onverwacht formaat van de dataset tijdens " + phaseNames[phase] + "."
	}
	cause, host = netcheck.Classify(err)
	if cause != netcheck.Other {
		return cause, host, netcheck.Text(cause, host, statusCode(err))
	}
	name := phaseNames[phase]
	if name == "" {
		name = "bijwerken"
	}
	return netcheck.Other, "", "Bijwerken mislukt tijdens " + name + " door een onverwachte fout op de server zelf."
}

func statusCode(err error) int {
	var se *netcheck.StatusError
	if errors.As(err, &se) {
		return se.Code
	}
	return 0
}

func minutes(d time.Duration) string {
	if d >= time.Hour && d%time.Hour == 0 {
		return fmt.Sprintf("%d uur", d/time.Hour)
	}
	return fmt.Sprintf("%d minuten", int(d.Round(time.Minute)/time.Minute))
}
