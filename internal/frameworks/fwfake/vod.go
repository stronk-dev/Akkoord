package fwfake

import (
	"bytes"
	fw "github.com/stronk-dev/akkoord/internal/frameworks"
	"io"
	"net/http"
	"strconv"
	"strings"
)

// Only test video uploads enter this in-memory store.
type Upload struct {
	Data                      []byte
	Keep, Protected, Complete bool
}

func (f *Fake) vod(op, id string, in m) (m, int) {
	switch op {
	case "BeginVideo":
		if f.Uploads == nil {
			f.Uploads = map[string]*Upload{}
		}
		id = fw.RandomID()
		keep := in["keepOriginal"].(bool)
		size := int64(in["sizeBytes"].(float64))
		f.Uploads[id] = &Upload{Keep: keep}
		f.Objects[id] = fw.Object{Kind: "vod", ID: id, Name: in["title"].(string), Bytes: size}
		f.Status[id] = "UPLOADING"
		var parts []m
		const part = 4 << 20
		for i := 1; int64((i-1)*part) < size; i++ {
			parts = append(parts, m{"partNumber": i, "presignedUrl": "https://storage.test/" + id + "?part=" + strconv.Itoa(i)})
		}
		return m{"createVodUpload": m{"__typename": "VodUploadSession", "id": "session-" + id, "artifactHash": id, "partSize": part, "keepOriginal": keep, "parts": parts}}, 200
	case "AbortVideo":
		id = strings.TrimPrefix(id, "session-")
		delete(f.Uploads, id)
		delete(f.Objects, id)
		return m{"abortVodUpload": m{"__typename": "DeleteSuccess"}}, 200
	case "CompleteVideo":
		id = strings.TrimPrefix(in["uploadId"].(string), "session-")
		u := f.Uploads[id]
		if u == nil || !u.Protected || int64(len(u.Data)) != f.Objects[id].Bytes {
			return nil, 400
		}
		u.Complete = true
		f.Status[id] = "READY"
		return m{"completeVodUpload": m{"__typename": "VodAsset", "artifactHash": id}}, 200
	case "OriginalVideo":
		if u := f.Uploads[id]; u != nil && u.Keep && u.Complete {
			return m{"createVodOriginalDownload": m{"__typename": "VodOriginalDownload", "url": "https://storage.test/" + id, "sizeBytes": len(u.Data)}}, 200
		}
		return m{"createVodOriginalDownload": m{"__typename": "NotFoundError"}}, 200
	}
	return nil, 400
}
func (f *Fake) signed(req *http.Request) (*http.Response, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	id := strings.TrimPrefix(req.URL.Path, "/")
	u := f.Uploads[id]
	if u == nil || !u.Protected || req.Header.Get("Authorization") != "" {
		return nil, fw.Auth
	}
	h := http.Header{}
	var data []byte
	switch req.Method {
	case "PUT":
		defer req.Body.Close()
		part, err := io.ReadAll(req.Body)
		if err != nil {
			return nil, fw.Network
		}
		u.Data = append(u.Data, part...)
		h.Set("ETag", `"00000000000000000000000000000000"`)
	case "GET":
		if !u.Complete || !u.Keep {
			return nil, fw.Missing
		}
		data = bytes.Clone(u.Data)
		if f.Corrupt && len(data) > 0 {
			data[0] ^= 1
		}
	default:
		return nil, fw.Invalid
	}
	return &http.Response{StatusCode: 200, Header: h, Body: io.NopCloser(bytes.NewReader(data)), ContentLength: int64(len(data)), Request: req}, nil
}
