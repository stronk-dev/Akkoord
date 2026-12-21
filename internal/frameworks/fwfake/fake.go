// Package fwfake implements the connector contract in memory. The command
// line flag selects this transport directly. No DNS, sockets or callbacks.
package fwfake

import (
	"bytes"
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"encoding/json"
	"encoding/pem"
	"io"
	"net/http"
	"sync"

	fw "github.com/stronk-dev/akkoord/internal/frameworks"
)

const Endpoint = "https://frameworks.test/graphql"

type Fake struct {
	AutoSignal   bool   // CLI test instances simulate a connected encoder
	ChapterBytes []byte // test override for the synthetic five-second MKV
	chapters     map[string]*fakeChapter
	streams      map[string]*fakeBroadcast
	Uploads      map[string]*Upload
	Corrupt      bool
	mu           sync.Mutex
	Keys         map[string]fw.Key
	Objects      map[string]fw.Object
	Status       map[string]string
	Calls        []string
	Fail         int
	Unverified   bool
}

func New() *Fake {
	return &Fake{chapters: map[string]*fakeChapter{}, Keys: map[string]fw.Key{}, Objects: map[string]fw.Object{}, Status: map[string]string{}}
}

type m = map[string]any

func (f *Fake) RoundTrip(req *http.Request) (*http.Response, error) {
	if req.URL.Host == "chapters.test" {
		return f.chapterResponse(req)
	}
	if req.URL.Host == "storage.test" {
		return f.signed(req)
	}
	defer req.Body.Close()
	var q struct {
		OperationName, Query string
		Variables            struct {
			Name, ID, Protocol string
			Input              m
		}
	}
	if json.NewDecoder(req.Body).Decode(&q) != nil {
		return nil, fw.Invalid
	}
	if q.OperationName == "Viewer" {
		if req.Header.Get("X-Frameworks-Playback-JWT") == "" {
			return nil, fw.Auth
		}
		q.Variables.Input = m{"protocol": q.Variables.Protocol}
	}
	raw, code := f.answer(req.Header.Get("Authorization"), q.OperationName, q.Variables.Name, q.Variables.ID, q.Variables.Input)
	b, _ := json.Marshal(m{"data": raw})
	return &http.Response{StatusCode: code, Header: http.Header{"Content-Type": []string{"application/json"}}, Body: io.NopCloser(bytes.NewReader(b)), Request: req}, nil
}

func (f *Fake) answer(token, op, name, id string, in m) (m, int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.Calls = append(f.Calls, op)
	if f.Fail != 0 {
		return nil, f.Fail
	}
	if token == "Bearer bad" || token == "Bearer " {
		return nil, 401
	}
	if out, code := f.broadcast(op, id, in); code != 0 {
		return out, code
	}
	switch op {
	case "DVRChapters", "DownloadChapter", "RetainDVR":
		return f.dvr(op, id, in)
	case "Ingest":
		for _, b := range f.streams {
			if b.key == id && b.secured {
				return m{"resolveIngestEndpoint": m{"primary": m{"whipUrl": "https://ingest.test/whip/" + id, "rtmpUrl": "rtmps://ingest.test/live/" + id, "srtUrl": "srt://ingest.test:1234?streamid=" + id}}}, 200
			}
		}
		return nil, 400
	case "VideoPlayback":
		if _, ok := f.Objects[id]; !ok {
			return m{"vodAsset": nil}, 200
		}
		status := f.Status[id]
		if status == "" {
			status = "READY"
		}
		return m{"vodAsset": m{"status": status, "playbackId": "opaque-video"}}, 200
	case "Viewer":
		protocol, _ := in["protocol"].(string)
		path := map[string]string{"HLS": "/hls/index.m3u8", "WHEP": "/whep/stream"}[protocol]
		if id == "" || path == "" {
			return nil, 400
		}
		return m{"resolveViewerEndpoint": m{"primary": m{"url": "https://playback.test" + path}}}, 200
	case "Facts":
		return m{"accountVerification": m{"verified": token != "Bearer unverified" && !f.Unverified}, "tenant": m{"id": "test"}, "billingStatus": m{"currentTier": m{"tierName": "Free"}}, "mediaRetentionPolicy": m{"effectiveVodRetentionDays": 30, "effectiveDvrRetentionDays": 30, "bounds": m{"maxRecordingRetentionDays": 30}}}, 200
	case "BeginVideo", "CompleteVideo", "OriginalVideo", "AbortVideo":
		return f.vod(op, id, in)
	case "Retention":
		return m{"setMediaRetentionPolicy": m{"__typename": "MediaRetentionPolicy"}}, 200
	case "Keys":
		var keys []fw.Key
		for _, k := range f.Keys {
			keys = append(keys, k)
		}
		return m{"signingKeysConnection": m{"nodes": keys, "pageInfo": m{"hasNextPage": false}}}, 200
	case "Create":
		k, _ := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
		b, _ := x509.MarshalPKCS8PrivateKey(k)
		key := fw.Key{ID: fw.RandomID(), Kid: fw.RandomID()[:8], Name: name, Status: "ACTIVE"}
		f.Keys[key.ID] = key
		return m{"createSigningKey": m{"__typename": "CreateSigningKeySuccess", "signingKey": key, "privateKeyPem": string(pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: b}))}}, 200
	case "Revoke":
		delete(f.Keys, id)
		return m{"revokeSigningKey": m{"__typename": "SigningKey"}}, 200
	case "Policy":
		if id, ok := in["vodAssetId"].(string); ok && f.Uploads[id] != nil {
			f.Uploads[id].Protected = in["policy"] != nil
		}
		if in["policy"] == nil {
			return nil, 400
		}
		return m{"setPlaybackPolicy": m{"__typename": "VodAsset"}}, 200
	case "Video", "Recording", "Stream":
		key := map[string]string{"Video": "vodAsset", "Recording": "dvrRecording", "Stream": "stream"}[op]
		if _, ok := f.Objects[id]; !ok {
			return m{key: nil}, 200
		}
		status := f.Status[id]
		if status == "" {
			status = "READY"
		}
		return m{key: m{"id": id, "status": status, "sizeBytes": f.Objects[id].Bytes, "durationSeconds": f.Objects[id].Seconds}}, 200
	case "Assets", "Streams":
		var nodes []m
		for _, o := range f.Objects {
			if o.Kind == "stream" && op == "Streams" {
				nodes = append(nodes, m{"id": o.ID, "name": o.Name})
			}
			if o.Kind != "stream" && op == "Assets" {
				nodes = append(nodes, m{"kind": map[string]string{"vod": "VOD", "dvr": "DVR"}[o.Kind], "deleteId": o.ID, "title": o.Name, "sizeBytes": o.Bytes})
			}
		}
		if op == "Streams" {
			return m{"streamsConnection": m{"nodes": nodes, "pageInfo": m{"hasNextPage": false}}}, 200
		}
		return m{"storageArtifactsConnection": m{"nodes": nodes, "hasNextPage": false}}, 200
	case "DeleteStream", "DeleteRecording", "DeleteVideo":
		key := map[string]string{"DeleteVideo": "deleteVodAsset", "DeleteRecording": "deleteDVR", "DeleteStream": "deleteStream"}[op]
		typ := "DeleteSuccess"
		if _, ok := f.Objects[id]; !ok {
			typ = "NotFoundError"
		}
		delete(f.chapters, id)
		delete(f.Uploads, id)
		delete(f.Objects, id)
		return m{key: m{"__typename": typ}}, 200
	}
	return nil, 400
}
