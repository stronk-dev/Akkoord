package frameworks

import (
	"context"
	"strings"
	"time"
)

// Creation cannot return the key. It is fetched separately only once
// the stream has a playback policy and a durable local owner.
func init() {
	operations["CreateBroadcast"] = `mutation CreateBroadcast($input:CreateStreamInput!){createStream(input:$input){__typename ...on Stream{id}}}`
	operations["ConfigureBroadcast"] = `mutation ConfigureBroadcast($id:ID!,$input:UpdateStreamInput!){updateStream(id:$id,input:$input){__typename ...on Stream{id playbackId record liveVideoAbr monitoring}}}`
	operations["StartDVR"] = `mutation StartDVR($id:ID!){startDVR(streamId:$id){__typename ...on DVRRequest{dvrHash}}}`
	operations["PublisherKey"] = `query PublisherKey($id:ID!){stream(id:$id){streamKey}}`
	operations["EndPublisher"] = `mutation EndPublisher($id:ID!){refreshStreamKey(id:$id,endActiveSession:true){__typename}}`
	operations["DisconnectEncoder"] = `mutation DisconnectEncoder($id:ID!){disconnectIngest(streamId:$id){__typename}}`
	operations["BroadcastState"] = `query BroadcastState($id:ID!){stream(id:$id){ingest{isLive}}}`
	operations["Viewers"] = `query Viewers($id:ID!){stream(id:$id){metrics{currentViewers}}}`
	operations["BroadcastRecordings"] = `query BroadcastRecordings($id:ID!,$after:String){stream(id:$id){recordings(page:{first:50,after:$after}){nodes{kind deleteId playbackId sizeBytes createdAt} pageInfo{hasNextPage endCursor}}}}`
}

func (c *Client) CreateBroadcast(ctx context.Context, name string, record bool) (string, error) {
	var d struct {
		CreateStream struct {
			result
			ID string
		}
	}
	if !strings.HasPrefix(name, "ak-") {
		return "", Invalid
	}
	if err := c.call(ctx, "CreateBroadcast", variables{"input": variables{"name": name, "record": record, "liveVideoAbr": "OFF"}}, &d); err != nil {
		return "", err
	}
	if err := d.CreateStream.check("Stream"); err != nil {
		return "", err
	}
	if d.CreateStream.ID == "" {
		return "", Invalid
	}
	return d.CreateStream.ID, nil
}
func (c *Client) ConfigureBroadcast(ctx context.Context, id string, record bool) (string, error) {
	var d struct {
		UpdateStream struct {
			result
			ID, PlaybackID, LiveVideoAbr, Monitoring string
			Record                                   bool
		}
	}
	input := variables{"record": record, "liveVideoAbr": "OFF", "monitoring": "OFF", "dvrChapterMode": "WINDOW_SIZED"}
	if err := c.call(ctx, "ConfigureBroadcast", variables{"id": id, "input": input}, &d); err != nil {
		return "", err
	}
	v := d.UpdateStream
	if err := v.check("Stream"); err != nil {
		return "", err
	}
	if v.ID != id || v.PlaybackID == "" || v.LiveVideoAbr != "OFF" || v.Monitoring != "OFF" || v.Record != record {
		return "", Invalid
	}
	return v.PlaybackID, nil
}

// StartDVR begins a recording on an existing live ingest. Changing the
// stream's recording default alone only covers future ingest sessions.
func (c *Client) StartDVR(ctx context.Context, id string) error {
	var d struct {
		StartDVR struct {
			result
			DVRHash string
		}
	}
	if err := c.call(ctx, "StartDVR", variables{"id": id}, &d); err != nil {
		return err
	}
	if err := d.StartDVR.check("DVRRequest"); err != nil {
		return err
	}
	if d.StartDVR.DVRHash == "" {
		return Invalid
	}
	return nil
}

func (c *Client) PublisherKey(ctx context.Context, id string) (string, error) {
	var d struct{ Stream struct{ StreamKey string } }
	if err := c.call(ctx, "PublisherKey", variables{"id": id}, &d); err != nil {
		return "", err
	}
	if d.Stream.StreamKey == "" {
		return "", Missing
	}
	return d.Stream.StreamKey, nil
}
func (c *Client) EndPublisher(ctx context.Context, id string, fixed bool) error {
	var d struct{ RefreshStreamKey, DisconnectIngest result }
	if fixed {
		if _, err := c.ConfigureBroadcast(ctx, id, false); err != nil {
			return err
		}
		if err := c.call(ctx, "DisconnectEncoder", variables{"id": id}, &d); err != nil {
			return err
		}
		return d.DisconnectIngest.check("IngestDisconnectSuccess")
	}
	if err := c.call(ctx, "EndPublisher", variables{"id": id}, &d); err != nil {
		return err
	}
	return d.RefreshStreamKey.check("Stream")
}
func (c *Client) BroadcastState(ctx context.Context, id string) (bool, error) {
	var d struct {
		Stream *struct{ Ingest *struct{ IsLive bool } }
	}
	if err := c.call(ctx, "BroadcastState", variables{"id": id}, &d); err != nil {
		return false, err
	}
	if d.Stream == nil {
		return false, Missing
	}
	if d.Stream.Ingest == nil {
		return false, Network
	}
	return d.Stream.Ingest.IsLive, nil
}

// Analytics access is optional and is never needed for playback.
func (c *Client) Viewers(ctx context.Context, id string) (int, error) {
	var d struct {
		Stream struct{ Metrics *struct{ CurrentViewers int } }
	}
	if err := c.call(ctx, "Viewers", variables{"id": id}, &d); err != nil {
		return 0, err
	}
	if d.Stream.Metrics == nil || d.Stream.Metrics.CurrentViewers < 0 {
		return 0, Invalid
	}
	return d.Stream.Metrics.CurrentViewers, nil
}

type Recording struct {
	Kind, DeleteID, PlaybackID string
	SizeBytes                  float64
	CreatedAt                  time.Time
}

func (c *Client) BroadcastRecordings(ctx context.Context, id string) ([]Recording, error) {
	var out []Recording
	var after any
	for {
		var d struct {
			Stream *struct {
				Recordings struct {
					Nodes    []Recording
					PageInfo page
				}
			}
		}
		if err := c.call(ctx, "BroadcastRecordings", variables{"id": id, "after": after}, &d); err != nil {
			return nil, err
		}
		if d.Stream == nil {
			return nil, Missing
		}
		for _, v := range d.Stream.Recordings.Nodes {
			if v.Kind == "DVR" && v.DeleteID != "" {
				out = append(out, v)
			}
		}
		p := d.Stream.Recordings.PageInfo
		if !p.HasNextPage {
			return out, nil
		}
		if p.EndCursor == "" || after == p.EndCursor || len(out) > 10000 {
			return nil, Invalid
		}
		after = p.EndCursor
	}
}
