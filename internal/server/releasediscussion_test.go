package server

import "testing"

func TestReleaseDiscussion(t *testing.T) {
	f := newReleaseFixture(t)
	type obj = map[string]any
	code, rel := f.release(obj{"recording": f.take, "audience": "scene", "title": "Nachtbus"})
	want(t, code, 201)
	path := "/api/releases/" + relID(rel) + "/comments"
	post := f.post(t, obj{"body": "Nieuw in de studio", "audience": "scene", "as_band": true, "release": rel["id"]})
	want(t, f.other.do("POST", "/api/convs/"+itoa(post.ID)+"/messages", obj{"text": "Luid en duidelijk"}, nil), 201)
	f.post(t, obj{"body": "Voor de achterban", "audience": "aanhang", "as_band": true, "release": rel["id"]})
	want(t, f.fan.do("POST", path, obj{"body": "De fluit", "at": 200}, nil), 201)
	var comment struct{ ID int64 }
	want(t, f.other.do("POST", path, obj{"body": "Mooie klank", "plain": true}, &comment), 201)
	want(t, f.fan.do("POST", path, obj{"body": "Dank je", "parent": comment.ID}, nil), 201)
	want(t, f.fan.do("POST", path, obj{"body": "Het begin", "at": 0}, nil), 201)
	want(t, f.fan.do("POST", path, obj{"body": "Dubbele keuze", "plain": true, "at": 0}, nil), 400)
	type line struct {
		Body, Name string
		ID, Post   int64
		At         *int64
	}
	get := func(c *client) []line {
		t.Helper()
		var result struct{ Items []line }
		want(t, c.do("GET", path+"?all=1", nil, &result), 200)
		return result.Items
	}
	xs := get(f.other)
	if len(xs) != 6 || xs[0].Name != "One" || xs[0].Post != post.ID || xs[1].Body != "Luid en duidelijk" || xs[1].At != nil || xs[2].At == nil || *xs[2].At != 200 || xs[3].At != nil || xs[4].At != nil || xs[5].At == nil || *xs[5].At != 0 {
		t.Fatal(xs)
	}
	if ys := get(f.fan); len(ys) != 7 || ys[2].Body != "Voor de achterban" {
		t.Fatal(ys)
	}
	want(t, f.banned.do("GET", path+"?all=1", nil, nil), 404)
	want(t, f.a.do("PUT", path+"/"+itoa(xs[1].ID), obj{"hide": true}, nil), 404)
	want(t, f.a.do("POST", "/api/posts/"+itoa(post.ID)+"/replies/"+itoa(xs[1].ID)+"/hide", obj{"hide": true}, nil), 204)
	for _, row := range get(f.fan) {
		if row.Body == "Luid en duidelijk" {
			t.Fatal("hidden channel response escaped")
		}
	}
	want(t, f.a.do("DELETE", "/api/band/posts/"+itoa(post.ID), nil, nil), 204)
	if ys := get(f.other); len(ys) != 4 || ys[0].Body != "De fluit" {
		t.Fatal(ys)
	}
	want(t, f.a.do("PUT", "/api/band/releases/"+relID(rel), obj{"state": "withdrawn"}, nil), 200)
	want(t, f.fan.do("GET", path+"?all=1", nil, nil), 404)
}
