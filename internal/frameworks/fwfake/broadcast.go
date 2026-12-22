package fwfake

import fw "github.com/stronk-dev/akkoord/internal/frameworks"

type fakeBroadcast struct {
	key, playback         string
	record, secured, live bool
	viewers               int
	recordings            []m
}

// Go tests can model a source disconnect, reconnect and DVR rollover
// without exposing any test control route to a browser.
func (f *Fake) Signal(live bool, viewers int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	for id, b := range f.streams {
		f.signal(id, b, live, viewers)
	}
}

func (f *Fake) broadcast(op, id string, in m) (m, int) {
	switch op {
	case "CreateBroadcast":
		if len(in) != 3 || in["liveVideoAbr"] != "OFF" {
			return nil, 400
		}
		name, _ := in["name"].(string)
		id = fw.RandomID()
		if f.streams == nil {
			f.streams = map[string]*fakeBroadcast{}
		}
		f.Objects[id] = fw.Object{Kind: "stream", ID: id, Name: name}
		f.streams[id] = &fakeBroadcast{key: fw.RandomID(), playback: fw.RandomID(), record: in["record"] == true}
		return m{"createStream": m{"__typename": "Stream", "id": id}}, 200
	case "DeleteStream":
		delete(f.streams, id)
		return nil, 0
	case "Policy":
		target, _ := in["streamId"].(string)
		if b := f.streams[target]; b != nil {
			policy, _ := in["policy"].(m)
			if policy["type"] != "JWT" || policy["jwt"] == nil {
				return nil, 400
			}
			b.secured = true
			return m{"setPlaybackPolicy": m{"__typename": "Stream"}}, 200
		}
		if in["dvrRecordingId"] != nil {
			return m{"setPlaybackPolicy": m{"__typename": "DVRRequest"}}, 200
		}
		return nil, 0
	}
	b := f.streams[id]
	if b == nil {
		return nil, 0
	}
	switch op {
	case "ConfigureBroadcast":
		if in["liveVideoAbr"] != "OFF" || in["monitoring"] != "OFF" || in["dvrChapterMode"] != "WINDOW_SIZED" {
			return nil, 400
		}
		b.record = in["record"] == true
		return m{"updateStream": m{"__typename": "Stream", "id": id, "record": b.record, "playbackId": b.playback, "liveVideoAbr": "OFF", "monitoring": "OFF"}}, 200
	case "StartDVR":
		if !b.live || !b.secured {
			return nil, 400
		}
		return m{"startDVR": m{"__typename": "DVRRequest", "dvrHash": f.startDVR(id, b)}}, 200
	case "PublisherKey":
		if !b.secured {
			return nil, 403
		}
		return m{"stream": m{"streamKey": b.key}}, 200
	case "EndPublisher":
		b.key = fw.RandomID()
		f.signal(id, b, false, 0)
		return m{"refreshStreamKey": m{"__typename": "Stream"}}, 200
	case "DisconnectEncoder":
		f.signal(id, b, false, 0)
		return m{"disconnectIngest": m{"__typename": "IngestDisconnectSuccess"}}, 200
	case "BroadcastState":
		if f.AutoSignal {
			f.signal(id, b, true, 4)
		}
		return m{"stream": m{"ingest": m{"isLive": b.live}}}, 200
	case "Viewers":
		return m{"stream": m{"metrics": m{"currentViewers": b.viewers}}}, 200
	case "BroadcastRecordings":
		return m{"stream": m{"recordings": m{"nodes": b.recordings, "pageInfo": m{"hasNextPage": false}}}}, 200
	}
	return nil, 0
}
