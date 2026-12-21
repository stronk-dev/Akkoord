package frameworks

import (
	"context"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Only the authenticated gateway may hand out a signed object URL. Never
// forward the gateway credentials, cookies, file names or redirects to it.
func init() {
	operations["BeginVideo"] = `mutation BeginVideo($input:CreateVodUploadInput!){createVodUpload(input:$input){__typename ... on VodUploadSession{id artifactHash partSize keepOriginal parts{partNumber presignedUrl}}}}`
	operations["CompleteVideo"] = `mutation CompleteVideo($input:CompleteVodUploadInput!){completeVodUpload(input:$input){__typename ... on VodAsset{artifactHash}}}`
	operations["AbortVideo"] = `mutation AbortVideo($id:ID!){abortVodUpload(uploadId:$id){__typename}}`
	operations["OriginalVideo"] = `mutation OriginalVideo($id:ID!){createVodOriginalDownload(id:$id){__typename ... on VodOriginalDownload{url sizeBytes}}}`
}

type Upload struct {
	result
	ID, ArtifactHash string
	PartSize         int64
	KeepOriginal     *bool
	Parts            []struct {
		PartNumber   int
		PresignedURL string
	}
}

// BeginVideo reserves an opaque object. The caller must track it and set
// its JWT policy BEFORE sending a single byte.
func (c *Client) BeginVideo(ctx context.Context, name, ext string, size int64, keep bool) (Upload, error) {
	var d struct{ CreateVodUpload Upload }
	if size <= 0 || !strings.HasPrefix(name, "ak-") || !strings.Contains(name, "-vod-") {
		return Upload{}, Invalid
	}
	mime := map[string]string{"mp4": "video/mp4", "mov": "video/quicktime", "m4v": "video/mp4", "webm": "video/webm", "mkv": "video/x-matroska", "3gp": "video/3gpp"}[ext]
	if mime == "" {
		return Upload{}, Invalid
	}
	input := variables{"filename": name + "." + ext, "title": name, "sizeBytes": size, "contentType": mime, "keepOriginal": keep}
	if err := c.call(ctx, "BeginVideo", variables{"input": input}, &d); err != nil {
		return Upload{}, err
	}
	u := d.CreateVodUpload
	if err := u.check("VodUploadSession"); err != nil {
		return Upload{}, err
	}
	if u.ID == "" || u.ArtifactHash == "" || u.PartSize <= 0 || u.KeepOriginal == nil || *u.KeepOriginal != keep || (size-1)/u.PartSize+1 != int64(len(u.Parts)) {
		if u.ID != "" {
			c.AbortVideo(ctx, u.ID)
		}
		return Upload{}, Invalid
	}
	return u, nil
}
func (c *Client) AbortVideo(ctx context.Context, id string) {
	var d struct{ AbortVodUpload result }
	_ = c.call(ctx, "AbortVideo", variables{"id": id}, &d)
}

func (c *Client) signed(ctx context.Context, method, raw string, r io.Reader, n int64) (*http.Response, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.Fragment != "" {
		return nil, Invalid
	}
	req, err := http.NewRequestWithContext(ctx, method, raw, r)
	if err != nil {
		return nil, Invalid
	}
	req.ContentLength = n
	req.Header.Set("Accept-Encoding", "identity")
	h := *c.http
	h.Timeout = 6 * time.Hour
	res, err := h.Do(req)
	if err != nil {
		return nil, Network
	}
	if res.StatusCode != http.StatusOK {
		res.Body.Close()
		return nil, Network
	}
	return res, nil
}

func (c *Client) UploadVideo(ctx context.Context, u Upload, r io.ReaderAt, n int64) error {
	var parts []variables
	for i, p := range u.Parts {
		off := int64(i) * u.PartSize
		if p.PartNumber != i+1 || off >= n {
			return Invalid
		}
		size := min(u.PartSize, n-off)
		res, err := c.signed(ctx, "PUT", p.PresignedURL, io.NewSectionReader(r, off, size), size)
		if err != nil {
			return err
		}
		res.Body.Close()
		tag := res.Header.Get("ETag")
		if tag == "" || len(tag) > 512 {
			return Invalid
		}
		parts = append(parts, variables{"partNumber": p.PartNumber, "etag": tag})
	}
	var d struct {
		CompleteVodUpload struct {
			result
			ArtifactHash string
		}
	}
	if err := c.call(ctx, "CompleteVideo", variables{"input": variables{"uploadId": u.ID, "parts": parts}}, &d); err != nil {
		return err
	}
	v := d.CompleteVodUpload
	if err := v.check("VodAsset"); err != nil {
		return err
	}
	if v.ArtifactHash != u.ArtifactHash {
		return Invalid
	}
	return nil
}

// OriginalVideo is deliberately distinct from a processed media download.
// The caller also checks the streamed bytes and SHA-256 against its receipt.
func (c *Client) OriginalVideo(ctx context.Context, id string, size int64) (io.ReadCloser, error) {
	var d struct {
		CreateVodOriginalDownload struct {
			result
			URL       string
			SizeBytes int64
		}
	}
	if err := c.call(ctx, "OriginalVideo", variables{"id": id}, &d); err != nil {
		return nil, err
	}
	v := d.CreateVodOriginalDownload
	if err := v.check("VodOriginalDownload"); err != nil {
		return nil, err
	}
	if size <= 0 || v.SizeBytes != size {
		return nil, Invalid
	}
	res, err := c.signed(ctx, "GET", v.URL, nil, 0)
	if err != nil {
		return nil, err
	}
	if res.ContentLength > 0 && res.ContentLength != size {
		res.Body.Close()
		return nil, Invalid
	}
	return res.Body, nil
}
