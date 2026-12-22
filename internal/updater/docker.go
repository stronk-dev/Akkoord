package updater

// A small client for the Docker Engine API over its local socket: only the
// calls the helper needs to replace the app's container with another
// release and back. No registry credentials, no other host.

import (
	"bufio"
	"bytes"
	"context"
	"encoding/binary"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"
)

// Docker talks to the engine on a Unix socket.
type Docker struct {
	Socket string
	client *http.Client
}

// NewDocker returns a client for the engine socket at path.
func NewDocker(path string) *Docker {
	d := &Docker{Socket: path}
	d.client = &http.Client{Transport: &http.Transport{
		DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			var dl net.Dialer
			return dl.DialContext(ctx, "unix", path)
		},
		DisableKeepAlives: true,
	}}
	return d
}

type apiError struct {
	Status  int
	Message string
}

func (e *apiError) Error() string { return fmt.Sprintf("docker %d: %s", e.Status, e.Message) }

// do sends one request and decodes a JSON answer into out (when not nil).
func (d *Docker) do(ctx context.Context, method, path string, query url.Values, body, out any) error {
	var rd io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return err
		}
		rd = bytes.NewReader(b)
	}
	u := "http://docker" + path
	if len(query) > 0 {
		u += "?" + query.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, method, u, rd)
	if err != nil {
		return err
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	res, err := d.client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode >= 300 && res.StatusCode != http.StatusNotModified {
		var m struct{ Message string }
		b, _ := io.ReadAll(io.LimitReader(res.Body, 4096))
		json.Unmarshal(b, &m)
		return &apiError{res.StatusCode, m.Message}
	}
	if out == nil {
		io.Copy(io.Discard, io.LimitReader(res.Body, 1<<20))
		return nil
	}
	return json.NewDecoder(io.LimitReader(res.Body, 8<<20)).Decode(out)
}

type inspectDoc struct {
	ID     string `json:"Id"`
	Name   string
	Image  string // the image ID
	Config map[string]any
	State  struct {
		Running  bool
		Status   string
		ExitCode int
		Health   *struct{ Status string }
	}
	HostConfig      map[string]any
	NetworkSettings struct {
		Networks map[string]map[string]any
	}
}

func (d *Docker) inspect(ctx context.Context, id string) (inspectDoc, error) {
	var doc inspectDoc
	err := d.do(ctx, "GET", "/containers/"+url.PathEscape(id)+"/json", nil, nil, &doc)
	return doc, err
}

// Find returns the container of a Compose service: the one with the
// project and service labels, leaving out the helper's own previous copy.
func (d *Docker) Find(ctx context.Context, project, service string) (string, error) {
	f, _ := json.Marshal(map[string][]string{"label": {"com.docker.compose.project=" + project, "com.docker.compose.service=" + service}})
	var list []struct {
		ID    string `json:"Id"`
		Names []string
	}
	if err := d.do(ctx, "GET", "/containers/json", url.Values{"all": {"1"}, "filters": {string(f)}}, nil, &list); err != nil {
		return "", err
	}
	var found, previous []string
	for _, c := range list {
		if len(c.Names) > 0 && strings.HasSuffix(c.Names[0], previousSuffix) {
			previous = append(previous, c.ID)
			continue
		}
		found = append(found, c.ID)
	}
	// Only the previous container: a switch was cut off. Pass puts it back.
	if len(found) == 0 && len(previous) == 1 {
		return previous[0], nil
	}
	if len(found) != 1 {
		return "", fmt.Errorf("%d containers for service %s in project %s", len(found), service, project)
	}
	return found[0], nil
}

// Project reads the Compose project of the container with this ID or name
// (the helper's own, by its host name).
func (d *Docker) Project(ctx context.Context, id string) (string, error) {
	doc, err := d.inspect(ctx, id)
	if err != nil {
		return "", err
	}
	labels, _ := doc.Config["Labels"].(map[string]any)
	p, _ := labels["com.docker.compose.project"].(string)
	if p == "" {
		return "", errors.New("not started by Docker Compose")
	}
	return p, nil
}

// Inspect reports a container's name, image reference and state.
func (d *Docker) Inspect(ctx context.Context, id string) (Container, error) {
	doc, err := d.inspect(ctx, id)
	if err != nil {
		return Container{}, err
	}
	c := Container{ID: doc.ID, Name: strings.TrimPrefix(doc.Name, "/"), Running: doc.State.Running, ImageID: doc.Image}
	c.Image, _ = doc.Config["Image"].(string)
	if doc.State.Health != nil {
		c.Health = doc.State.Health.Status
	}
	return c, nil
}

// Pull fetches repository:tag. The engine streams progress; an error line
// in it is a failed pull.
func (d *Docker) Pull(ctx context.Context, ref string) error {
	repo, tag := splitRef(ref)
	req, err := http.NewRequestWithContext(ctx, "POST", "http://docker/images/create?"+url.Values{"fromImage": {repo}, "tag": {tag}}.Encode(), nil)
	if err != nil {
		return err
	}
	res, err := d.client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode >= 300 {
		var m struct{ Message string }
		json.NewDecoder(io.LimitReader(res.Body, 4096)).Decode(&m)
		return &apiError{res.StatusCode, m.Message}
	}
	sc := bufio.NewScanner(res.Body)
	sc.Buffer(make([]byte, 64<<10), 1<<20)
	for sc.Scan() {
		var line struct{ Error string }
		if json.Unmarshal(sc.Bytes(), &line) == nil && line.Error != "" {
			return errors.New(line.Error)
		}
	}
	return sc.Err()
}

// ImageID resolves a reference to the local image ID.
func (d *Docker) ImageID(ctx context.Context, ref string) (string, error) {
	var img struct {
		ID string `json:"Id"`
	}
	err := d.do(ctx, "GET", "/images/"+ref+"/json", nil, nil, &img)
	return img.ID, err
}

// Tag gives a local image another reference.
func (d *Docker) Tag(ctx context.Context, image, ref string) error {
	repo, tag := splitRef(ref)
	return d.do(ctx, "POST", "/images/"+image+"/tag", url.Values{"repo": {repo}, "tag": {tag}}, nil, nil)
}

// Run starts a one-off container of image with this entry point, without a
// network, waits for it and returns what it printed on stdout.
func (d *Docker) Run(ctx context.Context, image string, entrypoint []string) ([]byte, error) {
	var created struct {
		ID string `json:"Id"`
	}
	spec := map[string]any{"Image": image, "Entrypoint": entrypoint, "Cmd": []string{}, "NetworkDisabled": true,
		"Labels": map[string]string{"akkoord.updater": "probe"}, "HostConfig": map[string]any{"NetworkMode": "none"}}
	if err := d.do(ctx, "POST", "/containers/create", nil, spec, &created); err != nil {
		return nil, err
	}
	defer d.Remove(context.WithoutCancel(ctx), created.ID)
	if err := d.Start(ctx, created.ID); err != nil {
		return nil, err
	}
	var wait struct{ StatusCode int }
	if err := d.do(ctx, "POST", "/containers/"+created.ID+"/wait", nil, nil, &wait); err != nil {
		return nil, err
	}
	out, err := d.logs(ctx, created.ID)
	if err != nil {
		return nil, err
	}
	if wait.StatusCode != 0 {
		return out, fmt.Errorf("exit %d", wait.StatusCode)
	}
	return out, nil
}

func (d *Docker) logs(ctx context.Context, id string) ([]byte, error) {
	req, err := http.NewRequestWithContext(ctx, "GET", "http://docker/containers/"+id+"/logs?stdout=1", nil)
	if err != nil {
		return nil, err
	}
	res, err := d.client.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode >= 300 {
		return nil, &apiError{res.StatusCode, "logs"}
	}
	var out bytes.Buffer
	err = demux(io.LimitReader(res.Body, 4<<20), &out)
	return out.Bytes(), err
}

// demux splits the engine's multiplexed stream and keeps stdout.
func demux(r io.Reader, stdout io.Writer) error {
	var head [8]byte
	for {
		if _, err := io.ReadFull(r, head[:]); err != nil {
			if errors.Is(err, io.EOF) {
				return nil
			}
			return err
		}
		n := int64(binary.BigEndian.Uint32(head[4:]))
		w := io.Discard
		if head[0] == 1 {
			w = stdout
		}
		if _, err := io.CopyN(w, r, n); err != nil {
			return err
		}
	}
}

// Exec runs cmd in a running container with stdin and returns its stdout
// and exit code. stdin carries the request, so it never shows in a command
// line or the engine's events.
func (d *Docker) Exec(ctx context.Context, id string, cmd []string, stdin []byte) ([]byte, int, error) {
	var ex struct {
		ID string `json:"Id"`
	}
	if err := d.do(ctx, "POST", "/containers/"+url.PathEscape(id)+"/exec", nil,
		map[string]any{"AttachStdin": true, "AttachStdout": true, "AttachStderr": true, "Tty": false, "Cmd": cmd}, &ex); err != nil {
		return nil, 0, err
	}
	var dl net.Dialer
	conn, err := dl.DialContext(ctx, "unix", d.Socket)
	if err != nil {
		return nil, 0, err
	}
	defer conn.Close()
	if dead, ok := ctx.Deadline(); ok {
		conn.SetDeadline(dead)
	} else {
		conn.SetDeadline(time.Now().Add(2 * time.Minute))
	}
	body := `{"Detach":false,"Tty":false}`
	fmt.Fprintf(conn, "POST /exec/%s/start HTTP/1.1\r\nHost: docker\r\nContent-Type: application/json\r\nConnection: Upgrade\r\nUpgrade: tcp\r\nContent-Length: %d\r\n\r\n%s", ex.ID, len(body), body)
	br := bufio.NewReader(conn)
	res, err := http.ReadResponse(br, nil)
	if err != nil {
		return nil, 0, err
	}
	if res.StatusCode != http.StatusSwitchingProtocols && res.StatusCode != http.StatusOK {
		return nil, 0, &apiError{res.StatusCode, "exec"}
	}
	if len(stdin) > 0 {
		if _, err := conn.Write(stdin); err != nil {
			return nil, 0, err
		}
	}
	if uc, ok := conn.(*net.UnixConn); ok {
		uc.CloseWrite()
	}
	var out bytes.Buffer
	if err := demux(io.LimitReader(br, 4<<20), &out); err != nil {
		return nil, 0, err
	}
	var state struct {
		Running  bool
		ExitCode int
	}
	for i := 0; i < 50; i++ {
		if err := d.do(ctx, "GET", "/exec/"+ex.ID+"/json", nil, nil, &state); err != nil {
			return nil, 0, err
		}
		if !state.Running {
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	return out.Bytes(), state.ExitCode, nil
}

// Stop stops a container, giving it seconds to shut down cleanly.
func (d *Docker) Stop(ctx context.Context, id string, seconds int) error {
	return d.do(ctx, "POST", "/containers/"+url.PathEscape(id)+"/stop", url.Values{"t": {fmt.Sprint(seconds)}}, nil, nil)
}

// Start starts a container.
func (d *Docker) Start(ctx context.Context, id string) error {
	return d.do(ctx, "POST", "/containers/"+url.PathEscape(id)+"/start", nil, nil, nil)
}

// Rename renames a container.
func (d *Docker) Rename(ctx context.Context, id, name string) error {
	return d.do(ctx, "POST", "/containers/"+url.PathEscape(id)+"/rename", url.Values{"name": {name}}, nil, nil)
}

// Remove removes a container.
func (d *Docker) Remove(ctx context.Context, id string) error {
	return d.do(ctx, "DELETE", "/containers/"+url.PathEscape(id), url.Values{"force": {"1"}}, nil, nil)
}

// Clone creates a container named name with the configuration, mounts,
// ports, labels and networks of id, on image ref. It is not started.
func (d *Docker) Clone(ctx context.Context, id, name, ref string) (string, error) {
	doc, err := d.inspect(ctx, id)
	if err != nil {
		return "", err
	}
	short := doc.ID
	if len(short) > 12 {
		short = short[:12]
	}
	spec := map[string]any{}
	for k, v := range doc.Config {
		spec[k] = v
	}
	spec["Image"] = ref
	if h, _ := spec["Hostname"].(string); h == short {
		delete(spec, "Hostname")
	}
	spec["HostConfig"] = doc.HostConfig
	endpoint := func(e map[string]any) map[string]any {
		out := map[string]any{}
		if a, ok := e["Aliases"].([]any); ok {
			var keep []any
			for _, x := range a {
				if s, _ := x.(string); s != short {
					keep = append(keep, x)
				}
			}
			out["Aliases"] = keep
		}
		for _, k := range []string{"IPAMConfig", "Links", "DriverOpts"} {
			if v, ok := e[k]; ok && v != nil {
				out[k] = v
			}
		}
		return out
	}
	// The first network at creation (older engines take one), the others
	// connected afterwards.
	mode, _ := doc.HostConfig["NetworkMode"].(string)
	var first string
	if _, ok := doc.NetworkSettings.Networks[mode]; ok {
		first = mode
	} else {
		for n := range doc.NetworkSettings.Networks {
			first = n
			break
		}
	}
	if first != "" {
		spec["NetworkingConfig"] = map[string]any{"EndpointsConfig": map[string]any{first: endpoint(doc.NetworkSettings.Networks[first])}}
	}
	var created struct {
		ID string `json:"Id"`
	}
	if err := d.do(ctx, "POST", "/containers/create", url.Values{"name": {name}}, spec, &created); err != nil {
		return "", err
	}
	for n, e := range doc.NetworkSettings.Networks {
		if n == first {
			continue
		}
		if err := d.do(ctx, "POST", "/networks/"+url.PathEscape(n)+"/connect", nil,
			map[string]any{"Container": created.ID, "EndpointConfig": endpoint(e)}, nil); err != nil {
			d.Remove(context.WithoutCancel(ctx), created.ID)
			return "", err
		}
	}
	return created.ID, nil
}

// splitRef splits repository[:tag]; a reference without a tag is latest.
func splitRef(ref string) (repo, tag string) {
	ref, _, _ = strings.Cut(ref, "@")
	i := strings.LastIndex(ref, ":")
	if i < 0 || strings.Contains(ref[i:], "/") {
		return ref, "latest"
	}
	return ref[:i], ref[i+1:]
}
