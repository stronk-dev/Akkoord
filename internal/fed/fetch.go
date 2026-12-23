package fed

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/stronk-dev/akkoord/internal/version"
)

// FetchDocument is the one request a band move may make to the other server
// (AGENTS.md rule 5, band moves; product/V09/design.md §9.1): on an admin's
// tap, one fixed GET of https://{origin}/.well-known/akkoord, to show and
// pin its key. A fixed User-Agent, no cookies, no body, no redirects
// followed, at most 64 KiB, 10 seconds. Plain http only for a loopback
// origin (a rehearsal on one machine). The caller passes only the origin
// entered for this move.
func FetchDocument(ctx context.Context, origin string, client *http.Client) (Document, error) {
	u, err := url.Parse(origin)
	if err != nil || u.Host == "" || u.User != nil || (u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" {
		return Document{}, errors.New("not an origin")
	}
	switch u.Scheme {
	case "https":
	case "http":
		if h := u.Hostname(); h != "localhost" && h != "127.0.0.1" && h != "::1" {
			return Document{}, errors.New("an origin must use https")
		}
	default:
		return Document{}, errors.New("not an origin")
	}
	if client == nil {
		client = &http.Client{}
	}
	c := *client
	c.Jar = nil
	c.Timeout = 10 * time.Second
	c.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, u.Scheme+"://"+strings.ToLower(u.Host)+WellKnownPath, nil)
	if err != nil {
		return Document{}, err
	}
	req.Header.Set("User-Agent", "Akkoord/"+version.Version+" (band move key check)")
	req.Header.Set("Accept", "application/json")
	res, err := c.Do(req)
	if err != nil {
		return Document{}, errors.New("the server did not answer")
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return Document{}, errors.New("the server did not give its key")
	}
	raw, err := io.ReadAll(io.LimitReader(res.Body, 64<<10+1))
	if err != nil || len(raw) > 64<<10 {
		return Document{}, errors.New("the server's answer is too large")
	}
	var d Document
	if json.Unmarshal(raw, &d) != nil || d.Software != "akkoord" {
		return Document{}, errors.New("this is not an Akkoord server")
	}
	return d, nil
}

// CurrentKey is the document's newest key that is not retired.
func (d Document) CurrentKey() (DocKey, bool) {
	for _, k := range d.Keys {
		if k.Retired == "" {
			return k, true
		}
	}
	return DocKey{}, false
}
