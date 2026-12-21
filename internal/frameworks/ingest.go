package frameworks

import (
	"context"
	"net/url"
)

// Ask for exactly one protocol. Ingest URLs include credentials and may be
// short-lived. A reconnect needs a new placement, never a guessed URL.
func init() {
	operations["Ingest"] = `query Ingest($id:String!,$name:MediaIngestProtocol!){resolveIngestEndpoint(streamKey:$id,protocol:$name){primary{whipUrl rtmpUrl srtUrl}}}`
}
func (c *Client) Ingest(ctx context.Context, key, protocol string) (string, error) {
	var d struct {
		ResolveIngestEndpoint struct {
			Primary struct{ WhipURL, RtmpURL, SrtURL string }
		}
	}
	if key == "" || (protocol != "WHIP" && protocol != "RTMP" && protocol != "SRT") {
		return "", Invalid
	}
	if err := c.call(ctx, "Ingest", variables{"id": key, "name": protocol}, &d); err != nil {
		return "", err
	}
	e := d.ResolveIngestEndpoint.Primary
	raw := map[string]string{"WHIP": e.WhipURL, "RTMP": e.RtmpURL, "SRT": e.SrtURL}[protocol]
	u, err := url.Parse(raw)
	if err != nil || u.Hostname() == "" || u.User != nil || u.Fragment != "" {
		return "", Invalid
	}
	if protocol == "WHIP" && u.Scheme != "https" || protocol == "RTMP" && u.Scheme != "rtmp" && u.Scheme != "rtmps" || protocol == "SRT" && u.Scheme != "srt" {
		return "", Invalid
	}
	return raw, nil
}
