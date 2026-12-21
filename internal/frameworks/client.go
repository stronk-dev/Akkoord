// Package frameworks is the server-only boundary for the configured
// GraphQL tenant. All operations are fixed. Provider errors can contain
// secrets, so only the classes below cross the boundary.
package frameworks

import (
	"bytes"
	"context"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/x509"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"encoding/pem"
	"errors"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

var (
	Network    = errors.New("network")
	Auth       = errors.New("auth")
	Rate       = errors.New("limit")
	Missing    = errors.New("missing")
	Invalid    = errors.New("invalid")
	Unverified = errors.New("unverified")
)

type Client struct {
	url, token string
	http       *http.Client
}

// The endpoint is the complete HTTPS GraphQL URL. Never follow a
// redirect, reuse a browser session or expose a bearer token in a URL.
func New(endpoint, token string, transport http.RoundTripper) (*Client, error) {
	u, err := url.Parse(endpoint)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.RawQuery != "" || u.Fragment != "" || len(endpoint) > 512 || strings.TrimSpace(token) == "" || len(token) > 8192 || strings.ContainsAny(token, "\r\n") {
		return nil, Invalid
	}
	return &Client{endpoint, token, &http.Client{Transport: transport, Timeout: 12 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}, nil
}

const factsFields = `accountVerification{verified} tenant{id} billingStatus{currentTier{tierName}} mediaRetentionPolicy{effectiveVodRetentionDays effectiveDvrRetentionDays bounds{maxRecordingRetentionDays}}`

var operations = map[string]string{
	"Facts":           `query Facts{` + factsFields + `}`,
	"Keys":            `query Keys($after:String){signingKeysConnection(status:"active",page:{first:50, after:$after}){nodes{id name kid status} pageInfo{hasNextPage endCursor}}}`,
	"Create":          `mutation Create($name:String!){createSigningKey(input:{name:$name}){__typename ...on CreateSigningKeySuccess{signingKey{id kid name status} privateKeyPem}}}`,
	"Revoke":          `mutation Revoke($id:ID!){revokeSigningKey(id:$id){__typename}}`,
	"Policy":          `mutation Policy($input:SetPlaybackPolicyInput!){setPlaybackPolicy(input:$input){__typename}}`,
	"Retention":       `mutation Retention($input:SetMediaRetentionPolicyInput!){setMediaRetentionPolicy(input:$input){__typename}}`,
	"Video":           `query Video($id:ID!){vodAsset(id:$id){id status sizeBytes expiresAt}}`,
	"Recording":       `query Recording($id:ID!){dvrRecording(id:$id){dvrHash status sizeBytes durationSeconds isExpired isFinalized}}`,
	"Stream":          `query Stream($id:ID!){stream(id:$id){id}}`,
	"DeleteVideo":     `mutation DeleteVideo($id:ID!){deleteVodAsset(id:$id){__typename}}`,
	"DeleteRecording": `mutation DeleteRecording($id:ID!){deleteDVR(dvrHash:$id){__typename}}`,
	"DeleteStream":    `mutation DeleteStream($id:ID!){deleteStream(id:$id){__typename}}`,
	"Streams":         `query Streams($prefix:String!,$after:String){streamsConnection(search:$prefix,page:{first:50,after:$after}){nodes{id name} pageInfo{hasNextPage endCursor}}}`,
	"Assets":          `query Assets($prefix:String!,$offset:Int!){storageArtifactsConnection(input:{first:50,offset:$offset,search:$prefix,kinds:[VOD,DVR]}){nodes{deleteId kind title streamTitle sizeBytes} hasNextPage}}`,
}

type variables map[string]any

func (c *Client) call(ctx context.Context, op string, vars variables, out any) error {
	return c.request(ctx, op, vars, out, "", "")
}

func (c *Client) request(ctx context.Context, op string, vars variables, out any, viewerToken, origin string) error {
	q, ok := operations[op]
	if !ok {
		return Invalid
	}
	raw, err := json.Marshal(variables{"operationName": op, "query": q, "variables": vars})
	if err != nil {
		return Invalid
	}
	req, err := http.NewRequestWithContext(ctx, "POST", c.url, bytes.NewReader(raw))
	if err != nil {
		return Invalid
	}
	req.Header.Set("Authorization", "Bearer "+c.token)
	req.Header.Set("Content-Type", "application/json")
	if viewerToken != "" {
		req.Header.Set("X-Frameworks-Playback-JWT", viewerToken)
		if origin != "" {
			req.Header.Set("Origin", origin)
		}
	}
	res, err := c.http.Do(req)
	if err != nil {
		return Network
	}
	defer res.Body.Close()
	switch res.StatusCode {
	case 401, 403:
		return Auth
	case 429:
		return Rate
	}
	if res.StatusCode != 200 {
		return Network
	}
	var data struct {
		Data   json.RawMessage
		Errors []struct{ Extensions struct{ Code string } }
	}
	if err = json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&data); err != nil {
		return Invalid
	}
	if len(data.Errors) > 0 {
		switch data.Errors[0].Extensions.Code {
		case "UNAUTHENTICATED", "UNAUTHORIZED", "FORBIDDEN":
			return Auth
		case "RATE_LIMITED":
			return Rate
		case "NOT_FOUND":
			return Missing
		}
		return Invalid
	}
	if string(data.Data) == "null" || json.Unmarshal(data.Data, out) != nil {
		return Invalid
	}
	return nil
}

type result struct {
	Type string `json:"__typename"`
}

func (r result) check(want ...string) error {
	for _, w := range want {
		if r.Type == w {
			return nil
		}
	}
	switch r.Type {
	case "AuthError":
		return Auth
	case "NotFoundError":
		return Missing
	case "RateLimitError":
		return Rate
	}
	return Invalid
}

type Facts struct {
	Tenant, Tier                  string
	Verified                      bool
	VideoDays, RecordingDays, Cap int
}

func (c *Client) Facts(ctx context.Context) (Facts, error) {
	var d struct {
		AccountVerification  struct{ Verified bool }
		Tenant               struct{ ID string }
		BillingStatus        struct{ CurrentTier struct{ TierName string } }
		MediaRetentionPolicy *struct {
			EffectiveVodRetentionDays, EffectiveDvrRetentionDays int
			Bounds                                               struct{ MaxRecordingRetentionDays int }
		}
	}
	if err := c.call(ctx, "Facts", nil, &d); err != nil {
		return Facts{}, err
	}
	r := d.MediaRetentionPolicy
	if d.Tenant.ID == "" || r == nil {
		return Facts{}, Invalid
	}
	return Facts{d.Tenant.ID, d.BillingStatus.CurrentTier.TierName, d.AccountVerification.Verified, r.EffectiveVodRetentionDays, r.EffectiveDvrRetentionDays, r.Bounds.MaxRecordingRetentionDays}, nil
}
func (c *Client) Retention(ctx context.Context, kind string, days int) error {
	if kind != "VOD" && kind != "DVR" || days < 0 {
		return Invalid
	}
	var d struct{ SetMediaRetentionPolicy result }
	if err := c.call(ctx, "Retention", variables{"input": variables{"targetType": kind, "days": days}}, &d); err != nil {
		return err
	}
	return d.SetMediaRetentionPolicy.check("MediaRetentionPolicy")
}

type Key struct{ ID, Kid, Name, Status string }
type Signing struct {
	Key     Key
	Private string
}
type page struct {
	HasNextPage bool
	EndCursor   string
}

func (c *Client) Keys(ctx context.Context) ([]Key, error) {
	var out []Key
	var after any
	for i := 0; i < 100; i++ {
		var d struct {
			SigningKeysConnection *struct {
				Nodes    []Key
				PageInfo page
			}
		}
		if err := c.call(ctx, "Keys", variables{"after": after}, &d); err != nil {
			return nil, err
		}
		p := d.SigningKeysConnection
		if p == nil {
			return nil, Invalid
		}
		out = append(out, p.Nodes...)
		if !p.PageInfo.HasNextPage {
			return out, nil
		}
		after = p.PageInfo.EndCursor
	}
	return nil, Invalid
}
func (c *Client) Create(ctx context.Context, name string) (Signing, error) {
	var d struct {
		CreateSigningKey struct {
			result
			SigningKey    Key
			PrivateKeyPem string
		}
	}
	if err := c.call(ctx, "Create", variables{"name": name}, &d); err != nil {
		return Signing{}, err
	}
	r := d.CreateSigningKey
	if err := r.check("CreateSigningKeySuccess"); err != nil {
		return Signing{}, err
	}
	s := Signing{r.SigningKey, r.PrivateKeyPem}
	if _, err := s.private(); err != nil || s.Key.Kid == "" || s.Key.ID == "" || s.Key.Status != "ACTIVE" || s.Key.Name != name {
		return Signing{}, Invalid
	}
	return s, nil
}
func (c *Client) Revoke(ctx context.Context, id string) error {
	var d struct{ RevokeSigningKey result }
	if err := c.call(ctx, "Revoke", variables{"id": id}, &d); err != nil {
		return err
	}
	return d.RevokeSigningKey.check("SigningKey", "NotFoundError")
}
func (s Signing) private() (*ecdsa.PrivateKey, error) {
	b, _ := pem.Decode([]byte(s.Private))
	if b == nil {
		return nil, Invalid
	}
	k, err := x509.ParseECPrivateKey(b.Bytes)
	if err != nil {
		a, _ := x509.ParsePKCS8PrivateKey(b.Bytes)
		k, _ = a.(*ecdsa.PrivateKey)
	}
	if k == nil || k.Curve != elliptic.P256() {
		return nil, Invalid
	}
	return k, nil
}

func RandomID() string {
	var v [16]byte
	if _, err := rand.Read(v[:]); err != nil {
		panic(err)
	}
	return hex.EncodeToString(v[:])
}

// Mint is called only after audience checks. The subject is random for
// every grant, never a member, account or workspace identifier.
func (s Signing) Mint(audience string, now time.Time) (string, error) {
	k, err := s.private()
	if err != nil || s.Key.Kid == "" || audience == "" {
		return "", Invalid
	}
	enc := base64.RawURLEncoding.EncodeToString
	part := func(v variables) string { b, _ := json.Marshal(v); return enc(b) }
	body := part(variables{"alg": "ES256", "kid": s.Key.Kid, "typ": "JWT"}) + "." + part(variables{"aud": audience, "sub": RandomID(), "iat": now.Unix(), "exp": now.Add(5 * time.Minute).Unix()})
	hash := sha256.Sum256([]byte(body))
	r, t, err := ecdsa.Sign(rand.Reader, k, hash[:])
	if err != nil {
		return "", Invalid
	}
	raw := make([]byte, 64)
	r.FillBytes(raw[:32])
	t.FillBytes(raw[32:])
	return body + "." + enc(raw), nil
}

type Object struct {
	Kind, ID, Name string
	Bytes, Seconds int64
	Expires        int64
}

func (c *Client) Policy(ctx context.Context, o Object, kids []string, origin string) error {
	target := map[string]string{"stream": "streamId", "vod": "vodAssetId", "dvr": "dvrRecordingId"}[o.Kind]
	if target == "" || len(kids) == 0 || o.Name == "" || o.ID == "" {
		return Invalid
	}
	p := variables{"type": "JWT", "jwt": variables{"allowedKids": kids, "requiredAudience": []string{o.Name}}}
	if origin != "" {
		p["allowedOrigins"] = []string{origin}
	}
	var d struct{ SetPlaybackPolicy result }
	if err := c.call(ctx, "Policy", variables{"input": variables{target: o.ID, "policy": p}}, &d); err != nil {
		return err
	}
	return d.SetPlaybackPolicy.check("Stream", "VodAsset", "DVRRequest")
}
func (c *Client) Delete(ctx context.Context, o Object) error {
	var d struct{ DeleteVodAsset, DeleteDVR, DeleteStream result }
	op := map[string]string{"vod": "DeleteVideo", "dvr": "DeleteRecording", "stream": "DeleteStream"}[o.Kind]
	err := c.call(ctx, op, variables{"id": o.ID}, &d)
	if err != nil {
		return err
	}
	return map[string]result{"vod": d.DeleteVodAsset, "dvr": d.DeleteDVR, "stream": d.DeleteStream}[o.Kind].check("DeleteSuccess")
}

func (c *Client) Poll(ctx context.Context, o *Object) (string, error) {
	type status struct {
		ExpiresAt              *time.Time
		Status                 string
		SizeBytes              float64
		DurationSeconds        int64
		IsFinalized, IsExpired bool
	}
	var d struct{ VodAsset, DVRRecording, Stream *status }
	op := map[string]string{"vod": "Video", "dvr": "Recording", "stream": "Stream"}[o.Kind]
	if err := c.call(ctx, op, variables{"id": o.ID}, &d); err != nil {
		return "", err
	}
	v := map[string]*status{"vod": d.VodAsset, "dvr": d.DVRRecording, "stream": d.Stream}[o.Kind]
	if v == nil {
		return "", Missing
	}
	if v.SizeBytes > 0 {
		o.Bytes = int64(v.SizeBytes)
	}
	if v.DurationSeconds > 0 {
		o.Seconds = v.DurationSeconds
	}
	if v.ExpiresAt != nil {
		o.Expires = v.ExpiresAt.Unix()
	}
	if v.IsExpired {
		return "", Missing
	}
	switch strings.ToUpper(v.Status) {
	case "DELETED", "EXPIRED":
		return "", Missing
	case "FAILED", "ERROR":
		return "failed", nil
	case "READY", "COMPLETED":
		return "ready", nil
	}
	if o.Kind == "stream" || v.IsFinalized {
		return "ready", nil
	}
	return "pending", nil
}

// Inventory must never trust the fuzzy provider search for deletion.
func (c *Client) Inventory(ctx context.Context, prefix string) ([]Object, error) {
	if !strings.HasPrefix(prefix, "ak-") || len(prefix) < 20 {
		return nil, Invalid
	}
	var out []Object
	for offset := 0; ; {
		var d struct {
			StorageArtifactsConnection *struct {
				Nodes []struct {
					Kind, Title, StreamTitle, DeleteID string
					SizeBytes                          float64
				}
				HasNextPage bool
			}
		}
		if err := c.call(ctx, "Assets", variables{"prefix": prefix, "offset": offset}, &d); err != nil {
			return nil, err
		}
		p := d.StorageArtifactsConnection
		if p == nil {
			return nil, Invalid
		}
		for _, a := range p.Nodes {
			name := a.Title
			if a.Kind == "DVR" && strings.HasPrefix(a.StreamTitle, prefix) {
				name = a.StreamTitle
			}
			if (a.Kind == "DVR" || a.Kind == "VOD") && strings.HasPrefix(name, prefix) && a.DeleteID != "" {
				out = append(out, Object{Kind: strings.ToLower(a.Kind), ID: a.DeleteID, Name: name, Bytes: int64(a.SizeBytes)})
			}
		}
		if !p.HasNextPage {
			break
		}
		offset += len(p.Nodes)
		if offset >= 5000 || len(p.Nodes) == 0 {
			return nil, Invalid
		}
	}
	var after any
	for i := 0; i < 100; i++ {
		var d struct {
			StreamsConnection *struct {
				Nodes    []struct{ Name, ID string }
				PageInfo page
			}
		}
		if err := c.call(ctx, "Streams", variables{"prefix": prefix, "after": after}, &d); err != nil {
			return nil, err
		}
		p := d.StreamsConnection
		if p == nil {
			return nil, Invalid
		}
		for _, a := range p.Nodes {
			if strings.HasPrefix(a.Name, prefix) && a.ID != "" {
				out = append(out, Object{Kind: "stream", ID: a.ID, Name: a.Name})
			}
		}
		if !p.PageInfo.HasNextPage {
			return out, nil
		}
		after = p.PageInfo.EndCursor
	}
	return nil, Invalid
}
