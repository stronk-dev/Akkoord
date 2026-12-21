package frameworks

import (
	"context"
	"io"
	"strings"
)

func init() {
	operations["DVRChapters"] = `query DVRChapters($id:ID!,$after:String){dvrRecording(id:$id){status isExpired chapters(page:{first:50,after:$after}){nodes{state playbackId startMs endMs} pageInfo{hasNextPage endCursor}}}}`
	operations["DownloadChapter"] = `mutation DownloadChapter($id:ID!){createMediaDownload(id:$id){__typename ... on MediaDownload{url sizeBytes}}}`
	operations["RetainDVR"] = `mutation RetainDVR($input:UpdateMediaRetentionInput!){updateMediaRetention(input:$input){__typename ... on EffectiveRetention{retentionDays}}}`
}

// ID is the chapter playback ID accepted by createMediaDownload. From and To
// are the actual media boundaries in Unix milliseconds. Only the last chapter
// of a fully finalized recording carries Complete.
type DVRChapter struct {
	ID       string
	From, To int64
	Complete bool
}

// The GraphQL schema uses Float even for byte counts and Unix milliseconds.
// Accept decimal and exponent notation, but never round a media boundary.
func positiveWhole(n float64) int64 {
	if n > 0 && n < 1<<53 && float64(int64(n)) == n {
		return int64(n)
	}
	return 0
}

// DVRChapters returns the finalized prefix, in playback order. A live clip can
// use that prefix. Whole recordings must wait for the final Complete marker.
func (c *Client) DVRChapters(ctx context.Context, remote string) ([]DVRChapter, error) {
	if remote == "" {
		return nil, Invalid
	}
	var out []DVRChapter
	var after any
	complete := true
	seen := map[string]bool{}
	for {
		var d struct {
			DVRRecording *struct {
				Status    string
				IsExpired bool
				Chapters  *struct {
					Nodes []struct {
						State, PlaybackID string
						StartMs, EndMs    float64
					}
					PageInfo page
				}
			}
		}
		if err := c.call(ctx, "DVRChapters", variables{"id": remote, "after": after}, &d); err != nil {
			return nil, err
		}
		v := d.DVRRecording
		if v == nil || v.IsExpired {
			return nil, Missing
		}
		switch strings.ToUpper(v.Status) {
		case "DELETED", "EXPIRED":
			return nil, Missing
		case "FAILED", "ERROR":
			return nil, Invalid
		case "READY", "COMPLETED":
		default:
			complete = false
		}
		if v.Chapters == nil {
			return nil, nil
		}
		for _, ch := range v.Chapters.Nodes {
			switch ch.State {
			case "FINALIZED", "FROZEN", "RECLAIMED":
			case "OPEN", "CLOSED", "FINALIZING":
				return out, nil
			default:
				return nil, Invalid
			}
			from, to := positiveWhole(ch.StartMs), positiveWhole(ch.EndMs)
			if ch.PlaybackID == "" || seen[ch.PlaybackID] || from == 0 || to <= from ||
				len(out) > 0 && from <= out[len(out)-1].From || len(out) >= 10000 {
				return nil, Invalid
			}
			seen[ch.PlaybackID] = true
			out = append(out, DVRChapter{ID: ch.PlaybackID, From: from, To: to})
		}
		p := v.Chapters.PageInfo
		if !p.HasNextPage {
			if len(out) > 0 {
				out[len(out)-1].Complete = complete
			}
			return out, nil
		}
		if p.EndCursor == "" || p.EndCursor == after || len(v.Chapters.Nodes) == 0 {
			return nil, Invalid
		}
		after = p.EndCursor
	}
}

// DownloadChapter opens one processed MKV, using a fresh signed URL without
// forwarding the tenant credential. The caller verifies the exact byte count.
func (c *Client) DownloadChapter(ctx context.Context, id string) (io.ReadCloser, int64, error) {
	if id == "" {
		return nil, 0, Invalid
	}
	var d struct {
		CreateMediaDownload struct {
			result
			URL       string
			SizeBytes float64
		}
	}
	if err := c.call(ctx, "DownloadChapter", variables{"id": id}, &d); err != nil {
		return nil, 0, err
	}
	v := d.CreateMediaDownload
	if err := v.check("MediaDownload"); err != nil {
		return nil, 0, err
	}
	size := positiveWhole(v.SizeBytes)
	if size == 0 {
		return nil, 0, Invalid
	}
	res, err := c.signed(ctx, "GET", v.URL, nil, 0)
	if err != nil {
		return nil, 0, err
	}
	if res.ContentLength >= 0 && res.ContentLength != size {
		res.Body.Close()
		return nil, 0, Invalid
	}
	return res.Body, size, nil
}

// RetainDVR overrides only this finalized recording. Zero keeps it forever.
func (c *Client) RetainDVR(ctx context.Context, remote string, days int) error {
	if remote == "" || days < 0 {
		return Invalid
	}
	var d struct {
		UpdateMediaRetention struct {
			result
			RetentionDays *int
		}
	}
	if err := c.call(ctx, "RetainDVR", variables{"input": variables{"targetType": "DVR", "targetId": remote, "retentionDays": days}}, &d); err != nil {
		return err
	}
	v := d.UpdateMediaRetention
	if err := v.check("EffectiveRetention"); err != nil {
		return err
	}
	if v.RetentionDays == nil || *v.RetentionDays != days {
		return Invalid
	}
	return nil
}
