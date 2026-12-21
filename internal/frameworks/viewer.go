package frameworks

import (
	"context"
	"net/url"
	"strings"
)

func init() {
	operations["Viewer"] = `query Viewer($id:String!,$protocol:MediaViewerProtocol!){resolveViewerEndpoint(contentId:$id,protocol:$protocol){primary{url}}}`
}

// Viewer resolves only the requested protocol through the configured API.
// Send the short-lived grant separately from the service credential. Never
// follow the returned address from this server or forward viewer headers.
func (c *Client) Viewer(ctx context.Context, playback, protocol, token, origin string) (string, error) {
	if playback == "" || token == "" || (protocol != "HLS" && protocol != "WHEP") {
		return "", Invalid
	}
	var d struct {
		ResolveViewerEndpoint struct{ Primary struct{ URL string } }
	}
	if err := c.request(ctx, "Viewer", variables{"id": playback, "protocol": protocol}, &d, token, origin); err != nil {
		return "", err
	}
	raw := d.ResolveViewerEndpoint.Primary.URL
	u, err := url.Parse(raw)
	if err != nil || u.Scheme != "https" || u.Hostname() == "" || u.User != nil || u.Fragment != "" || strings.Contains(raw, "\\") || len(raw) > 4096 {
		return "", Invalid
	}
	return u.String(), nil
}
