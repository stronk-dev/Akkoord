package server

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"image/jpeg"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

// The provider layer always constructs a new outbound request from metadata.
// In particular, never forward a user's headers, query string or pasted URL.
const lookupAgent = "Akkoord/1.0 (https://github.com/stronk-dev/Akkoord)"

var lookupIntervals = map[string]time.Duration{
	"api.deezer.com":       120 * time.Millisecond,
	"itunes.apple.com":     3100 * time.Millisecond,
	"musicbrainz.org":      1100 * time.Millisecond,
	"coverartarchive.org":  1100 * time.Millisecond,
	"accounts.spotify.com": time.Second,
	"api.spotify.com":      time.Second,
	"www.youtube.com":      time.Second,
	"www.googleapis.com":   time.Second,
}

type lookupClient struct {
	transport http.RoundTripper
	// intervals overrides lookupIntervals (the member-link client paces its
	// own hosts apart from search); nil uses the shared table.
	intervals map[string]time.Duration
	mu        sync.Mutex
	next      map[string]time.Time
	// spotifyApp hears what Spotify's token endpoint answered the app's
	// own keys (spotifyAppAnswer); nil in tools and tests.
	spotifyApp func(code int, why string)
}

var errProvider = errors.New("source unavailable")

// Bound contention instead of building a queue of searches. Check the clock
// again after every wait, so a concurrent Retry-After also holds earlier waiters.
func (c *lookupClient) pace(ctx context.Context, host string) error {
	table := lookupIntervals
	if c.intervals != nil {
		table = c.intervals
	}
	interval, ok := table[host]
	if !ok {
		return errProvider
	}
	until := time.Now().Add(4 * time.Second)
	for {
		c.mu.Lock()
		if c.next == nil {
			c.next = make(map[string]time.Time)
		}
		next := c.next[host]
		if !time.Now().Before(next) {
			c.next[host] = time.Now().Add(interval)
			c.mu.Unlock()
			return nil
		}
		c.mu.Unlock()
		if next.After(until) {
			return errProvider
		}
		select {
		case <-ctx.Done():
			return ctx.Err()
		case <-time.After(time.Until(next)):
		}
	}
}

func (c *lookupClient) fetch(req *http.Request, release string) ([]byte, error) {
	host := req.URL.Host
	if req.URL.Scheme != "https" || req.URL.User != nil || c.pace(req.Context(), host) != nil {
		return nil, errProvider
	}
	req.Header.Set("User-Agent", lookupAgent)
	cl := http.Client{Timeout: 5500 * time.Millisecond, Transport: c.transport, CheckRedirect: func(next *http.Request, via []*http.Request) error {
		if host != "coverartarchive.org" || !coverRedirect(next.URL, release, len(via)) {
			return http.ErrUseLastResponse
		}
		next.Header.Del("Referer")
		return nil
	}}
	res, err := cl.Do(req)
	if err != nil {
		return nil, errProvider
	}
	defer res.Body.Close()
	c.backoff(host, res)
	limit := 1 << 20
	if release != "" {
		limit = 96 << 10
	}
	if res.StatusCode != 200 || res.ContentLength > int64(limit) {
		return nil, errProvider
	}
	body, err := io.ReadAll(io.LimitReader(res.Body, int64(limit+1)))
	if err != nil || len(body) > limit {
		return nil, errProvider
	}
	return body, nil
}

// backoff holds the host until its Retry-After (a minute without one).
func (c *lookupClient) backoff(host string, res *http.Response) {
	if res.StatusCode != 429 && res.StatusCode != 503 {
		return
	}
	retry := time.Now().Add(time.Minute)
	value := res.Header.Get("Retry-After")
	if n, err := strconv.Atoi(value); err == nil && n > 0 && n <= 86400 {
		retry = time.Now().Add(time.Duration(n) * time.Second)
	} else if date, err := http.ParseTime(value); err == nil {
		retry = date
	}
	c.mu.Lock()
	if c.next == nil {
		c.next = make(map[string]time.Time)
	}
	if retry.After(c.next[host]) {
		c.next[host] = retry
	}
	c.mu.Unlock()
}

// send is fetch for calls whose status matters (a member's own Spotify):
// the same host gate, pacing and agent, no redirects, any status returned.
func (c *lookupClient) send(req *http.Request) (int, []byte, error) {
	host := req.URL.Host
	if req.URL.Scheme != "https" || req.URL.User != nil || c.pace(req.Context(), host) != nil {
		return 0, nil, errProvider
	}
	req.Header.Set("User-Agent", lookupAgent)
	cl := http.Client{Timeout: 8 * time.Second, Transport: c.transport, CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}}
	res, err := cl.Do(req)
	if err != nil {
		return 0, nil, errProvider
	}
	defer res.Body.Close()
	c.backoff(host, res)
	const limit = 1 << 20
	body, err := io.ReadAll(io.LimitReader(res.Body, limit+1))
	if err != nil || len(body) > limit {
		return res.StatusCode, nil, errProvider
	}
	return res.StatusCode, body, nil
}

func (c *lookupClient) json(ctx context.Context, endpoint string, params url.Values, headers http.Header, target any) error {
	var req *http.Request
	var err error
	if endpoint == "https://accounts.spotify.com/api/token" {
		req, err = http.NewRequestWithContext(ctx, "POST", endpoint, strings.NewReader(params.Encode()))
	} else {
		req, err = http.NewRequestWithContext(ctx, "GET", endpoint+"?"+params.Encode(), nil)
	}
	if err != nil {
		return errProvider
	}
	if headers != nil {
		req.Header = headers
	}
	req.Header.Set("Accept", "application/json")
	data, err := c.fetch(req, "")
	if err != nil || json.Unmarshal(data, target) != nil {
		return errProvider
	}
	return nil
}

var mbID = regexp.MustCompile(`^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`)
var archiveMirror = regexp.MustCompile(`^(ia|dn)[0-9]{5,8}\.[a-z]{2}\.archive\.org$`)
var archivePath = regexp.MustCompile(`^/[0-9]{1,3}/items/`)
var thumbFile = regexp.MustCompile(`^-[0-9]+_thumb250\.jpg$`)

// coverRedirectHost: the one host Cover Art Archive redirects to (step 1
// below); Verbinding testen probes it beside coverartarchive.org.
const coverRedirectHost = "archive.org"

// CAA /front-250 redirects to archive.org/download, then to that exact
// release's thumbnail on an Internet Archive file server. No other redirect
// or origin can be reached, even if a provider returns a malicious Location.
func coverRedirect(u *url.URL, id string, step int) bool {
	if !mbID.MatchString(id) || u.Scheme != "https" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || u.RawPath != "" {
		return false
	}
	prefix := "/download/"
	switch {
	case step == 1 && u.Host == coverRedirectHost:
	case step == 2 && archiveMirror.MatchString(u.Host):
		prefix = archivePath.FindString(u.Path)
		if prefix == "" {
			return false
		}
	default:
		return false
	}
	tail, ok := strings.CutPrefix(u.Path, prefix+"mbid-"+id+"/mbid-"+id)
	return ok && thumbFile.MatchString(tail)
}
func (c *lookupClient) artwork(ctx context.Context, release string, item *lookupResult) {
	if !mbID.MatchString(release) {
		return
	}
	cover := "https://coverartarchive.org/release/" + release + "/front"
	req, _ := http.NewRequestWithContext(ctx, "GET", cover+"-250", nil)
	data, err := c.fetch(req, release)
	if err != nil {
		return
	}
	cfg, err := jpeg.DecodeConfig(bytes.NewReader(data))
	if err != nil || cfg.Width > 500 || cfg.Height > 500 {
		return
	}
	item.Art = "data:image/jpeg;base64," + base64.StdEncoding.EncodeToString(data)
	item.Cover = cover
}
