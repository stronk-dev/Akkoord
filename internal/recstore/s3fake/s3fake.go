// Package s3fake is a path-style S3 bucket in a folder on loopback, for
// test instances only (`akkoord -fake-s3-dir DIR`, Go tests). It answers
// PUT, HEAD, GET with Range, DELETE and ListObjectsV2, checks the body
// against x-amz-content-sha256 as S3 does, and answers 503 to everything
// while DIR/.down exists, so a test can make the store stop answering.
// Signatures are not checked.
package s3fake

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/xml"
	"errors"
	"io"
	"io/fs"
	"net"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

// Server is a running fake bucket.
type Server struct {
	URL    string
	Bucket string
	dir    string
	srv    *http.Server
}

// Start serves bucket from dir on a loopback port.
func Start(dir, bucket string) (*Server, error) {
	if err := os.MkdirAll(dir, 0o700); err != nil {
		return nil, err
	}
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return nil, err
	}
	s := &Server{URL: "http://" + ln.Addr().String(), Bucket: bucket, dir: dir}
	s.srv = &http.Server{Handler: s, ReadHeaderTimeout: 10 * time.Second}
	go s.srv.Serve(ln)
	return s, nil
}

// Close stops it.
func (s *Server) Close() error { return s.srv.Close() }

// Down: the bucket answers 503 while down is set (the .down file).
func (s *Server) Down(down bool) error {
	p := filepath.Join(s.dir, ".down")
	if down {
		return os.WriteFile(p, nil, 0o600)
	}
	err := os.Remove(p)
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	return err
}

func (s *Server) file(key string) (string, bool) {
	key = path.Clean("/" + key)[1:]
	if key == "" || strings.HasPrefix(key, ".") || strings.Contains(key, "/.") {
		return "", false
	}
	return filepath.Join(s.dir, filepath.FromSlash(key)), true
}

func (s *Server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if _, err := os.Stat(filepath.Join(s.dir, ".down")); err == nil {
		w.WriteHeader(http.StatusServiceUnavailable)
		return
	}
	rest, ok := strings.CutPrefix(r.URL.Path, "/"+s.Bucket)
	if !ok || rest != "" && rest[0] != '/' {
		w.WriteHeader(http.StatusNotFound)
		return
	}
	key := strings.TrimPrefix(rest, "/")
	if key == "" {
		if r.Method == http.MethodGet && r.URL.Query().Get("list-type") == "2" {
			s.list(w, r.URL.Query().Get("prefix"))
			return
		}
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	p, ok := s.file(key)
	if !ok {
		w.WriteHeader(http.StatusBadRequest)
		return
	}
	switch r.Method {
	case http.MethodPut:
		s.put(w, r, p)
	case http.MethodDelete:
		os.Remove(p)
		w.WriteHeader(http.StatusNoContent)
	case http.MethodHead, http.MethodGet:
		f, err := os.Open(p)
		if err != nil {
			w.WriteHeader(http.StatusNotFound)
			return
		}
		defer f.Close()
		http.ServeContent(w, r, "", time.Time{}, f)
	default:
		w.WriteHeader(http.StatusMethodNotAllowed)
	}
}

func (s *Server) put(w http.ResponseWriter, r *http.Request, p string) {
	if err := os.MkdirAll(filepath.Dir(p), 0o700); err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	tmp, err := os.CreateTemp(filepath.Dir(p), ".put-*")
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	defer os.Remove(tmp.Name())
	h := sha256.New()
	_, err = io.Copy(io.MultiWriter(tmp, h), r.Body)
	if e := tmp.Close(); err == nil {
		err = e
	}
	if err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	if want := r.Header.Get("X-Amz-Content-Sha256"); want != "" && want != "UNSIGNED-PAYLOAD" && want != hex.EncodeToString(h.Sum(nil)) {
		w.WriteHeader(http.StatusBadRequest) // BadDigest
		return
	}
	if err := os.Rename(tmp.Name(), p); err != nil {
		w.WriteHeader(http.StatusInternalServerError)
		return
	}
	w.WriteHeader(http.StatusOK)
}

func (s *Server) list(w http.ResponseWriter, prefix string) {
	var keys []string
	filepath.WalkDir(s.dir, func(p string, d fs.DirEntry, err error) error {
		if err != nil || d.IsDir() || strings.HasPrefix(d.Name(), ".") {
			return nil
		}
		rel, err := filepath.Rel(s.dir, p)
		if err == nil && strings.HasPrefix(filepath.ToSlash(rel), prefix) {
			keys = append(keys, filepath.ToSlash(rel))
		}
		return nil
	})
	sort.Strings(keys)
	type content struct {
		Key string `xml:"Key"`
	}
	out := struct {
		XMLName     xml.Name  `xml:"ListBucketResult"`
		Contents    []content `xml:"Contents"`
		IsTruncated bool
	}{}
	for _, k := range keys {
		out.Contents = append(out.Contents, content{k})
	}
	w.Header().Set("Content-Type", "application/xml")
	xml.NewEncoder(w).Encode(out)
}
