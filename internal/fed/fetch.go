package fed

import (
	"bytes"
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
	base, err := CheckOrigin(origin)
	if err != nil {
		return Document{}, err
	}
	c := moveClient(client, 10*time.Second)
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, base+WellKnownPath, nil)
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

// CheckOrigin returns origin as "scheme://host[:port]" when it is a bare
// origin: https, or plain http only for a loopback host (a rehearsal on
// one machine); no user, path, query or fragment.
func CheckOrigin(origin string) (string, error) {
	u, err := url.Parse(origin)
	if err != nil || u.Host == "" || u.User != nil || (u.Path != "" && u.Path != "/") || u.RawQuery != "" || u.Fragment != "" {
		return "", errors.New("not an origin")
	}
	switch u.Scheme {
	case "https":
	case "http":
		if h := u.Hostname(); h != "localhost" && h != "127.0.0.1" && h != "::1" {
			return "", errors.New("an origin must use https")
		}
	default:
		return "", errors.New("not an origin")
	}
	return u.Scheme + "://" + strings.ToLower(u.Host), nil
}

// moveClient: no cookies, no redirects followed, a fixed timeout.
func moveClient(client *http.Client, timeout time.Duration) http.Client {
	if client == nil {
		client = &http.Client{}
	}
	c := *client
	c.Jar = nil
	c.Timeout = timeout
	c.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return c
}

// PostTimeout bounds one signed request of a band move (a statement, or one
// chunk of the bundle of at most MaxSignedBody bytes).
const PostTimeout = 60 * time.Second

// PostSigned is the band move's direct hand-off (AGENTS.md rule 5, band
// moves; product/V09/design.md §9.2): on an admin's tap, one POST of body
// to origin+path, signed with key (RFC 9421, the "akkoord" signature). The
// caller passes only the origin the admin entered for this move and a
// fixed path under /api/fed/move/. A fixed User-Agent, no cookies, no
// redirects followed, the answer read up to 64 KiB. It never retries.
func PostSigned(ctx context.Context, origin, path string, body []byte, key *ServerKey, client *http.Client) (int, []byte, error) {
	base, err := CheckOrigin(origin)
	if err != nil {
		return 0, nil, err
	}
	if !strings.HasPrefix(path, "/api/fed/move/") || strings.Contains(path, "..") {
		return 0, nil, errors.New("not a band move path")
	}
	if len(body) > MaxSignedBody {
		return 0, nil, errors.New("body larger than a signed request may be")
	}
	c := moveClient(client, PostTimeout)
	ctx, cancel := context.WithTimeout(ctx, PostTimeout)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+path, bytes.NewReader(body))
	if err != nil {
		return 0, nil, err
	}
	req.Header.Set("User-Agent", "Akkoord/"+version.Version+" (band move)")
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("Accept", "application/json")
	req.Header.Set("X-Akkoord", "1")
	if err := Sign(req, key); err != nil {
		return 0, nil, err
	}
	res, err := c.Do(req)
	if err != nil {
		return 0, nil, errors.New("the server did not answer")
	}
	defer res.Body.Close()
	raw, err := io.ReadAll(io.LimitReader(res.Body, 64<<10+1))
	if err != nil || len(raw) > 64<<10 {
		return res.StatusCode, nil, errors.New("the server's answer is too large")
	}
	return res.StatusCode, raw, nil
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
