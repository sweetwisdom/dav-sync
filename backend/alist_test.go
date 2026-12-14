package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"testing"
)

func TestAListBackup(t *testing.T) {
	const token = "private-alist-secret"
	const folder = "/网盘/新 目录"
	const filename = "文档 + #%25.txt"
	const target = folder + "/" + filename
	var mu sync.Mutex
	var dir, fail bool
	var uploads []string
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		if r.Header.Get("Authorization") != token {
			fmt.Fprint(w, `{"code":401,"message":"unauthorized"}`)
			return
		}
		reply := func(data any) { json.NewEncoder(w).Encode(map[string]any{"code": 200, "data": data}) }
		var input struct {
			Path string
			Page int
		}
		if r.Method == "POST" {
			if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
				t.Error(err)
				return
			}
		}
		switch r.Method + " " + r.URL.Path {
		case "GET /base/api/me":
			reply(map[string]string{"username": "owner"})
		case "POST /base/api/fs/list":
			if input.Path != "/网盘/" {
				t.Errorf("unexpected folder %q", input.Path)
			}
			if input.Page == 1 {
				fmt.Fprint(w, `{"code":200,"data":{"content":[{"name":"folder","is_dir":true},{"name":"file.txt","is_dir":false}],"total":3}}`)
			} else {
				fmt.Fprint(w, `{"code":200,"data":{"content":[{"name":"next","is_dir":true}],"total":3}}`)
			}
		case "POST /base/api/fs/get":
			switch {
			case input.Path == "/网盘" || input.Path == folder && dir:
				reply(alistEntry{Dir: true})
			case input.Path == target && len(uploads) > 0:
				reply(alistEntry{Name: filename, Size: int64(len(uploads[len(uploads)-1]))})
			default:
				fmt.Fprint(w, `{"code":500,"message":"failed get: object not found"}`)
			}
		case "POST /base/api/fs/mkdir":
			if input.Path != folder || dir {
				t.Errorf("unexpected mkdir %q", input.Path)
			}
			dir = true
			reply(nil)
		case "PUT /base/api/fs/put":
			p, err := url.PathUnescape(r.Header.Get("File-Path"))
			if err != nil || p != target || !dir || r.Header.Get("Overwrite") != "true" {
				t.Errorf("incorrect upload path/headers: %q", p)
			}
			data, err := io.ReadAll(r.Body)
			if err != nil || int64(len(data)) != r.ContentLength {
				t.Error("size mismatch")
			}
			if fail {
				fmt.Fprint(w, `{"code":500,"message":"internal error: private-alist-secret"}`)
				return
			}
			uploads = append(uploads, string(data))
			reply(nil)
		default:
			t.Errorf("unexpected %s %s", r.Method, r.URL.Path)
			w.WriteHeader(405)
		}
	}))
	defer server.Close()
	home := t.TempDir()
	s := new(Service)
	must(t, s.open(home))
	c := Connection{ID: "c", Name: "AList", Protocol: AList, URL: server.URL + "/base"}
	if _, err := s.Check(t.Context(), c, "expired", false); err == nil {
		t.Fatal("HTTP 200 with code 401 was accepted")
	}
	if _, err := s.Check(t.Context(), c, token, false); err != nil {
		t.Fatal(err)
	}
	must(t, s.SaveConnection(c, token))
	s = new(Service)
	must(t, s.open(home))
	if _, err := s.Check(t.Context(), c, "", true); err != nil {
		t.Fatal(err)
	}
	dirs, err := s.Folders(t.Context(), c.ID, "/网盘/")
	must(t, err)
	if !slices.Equal(dirs, []string{"folder", "next"}) {
		t.Fatal(dirs)
	}
	b := Backup{ID: "b", Name: "docs", Local: t.TempDir(), Remote: folder, ConnectionID: c.ID, Mode: "手动", Time: "08:00", Enabled: true}
	must(t, s.SaveBackup(b))
	src := filepath.Join(b.Local, filename)
	run := func() Task { must(t, s.Start(b.ID)); return finished(t, s) }
	must(t, os.WriteFile(src, []byte("first"), 0600))
	if task := run(); task.Status != "已完成" {
		t.Fatal(task, s.Files(task.ID))
	}
	if task := run(); s.Files(task.ID)[0].Status != "跳过" {
		t.Fatal("unchanged file uploaded again")
	}
	mu.Lock()
	fail = true
	mu.Unlock()
	must(t, os.WriteFile(src, []byte("second"), 0600))
	task := run()
	if task.Failed != 1 || task.Status != "部分失败" {
		t.Fatal("API failure ignored", task)
	}
	mu.Lock()
	fail = false
	mu.Unlock()
	must(t, s.Retry(task.ID))
	if finished(t, s).Status != "已完成" {
		t.Fatal("retry failed")
	}
	must(t, os.WriteFile(src, nil, 0600))
	if task := run(); task.Status != "已完成" {
		t.Fatal(task, s.Files(task.ID))
	}
	mu.Lock()
	if !slices.Equal(uploads, []string{"first", "second", ""}) {
		t.Error(uploads)
	}
	mu.Unlock()
	data, err := os.ReadFile(s.file)
	must(t, err)
	if strings.Contains(string(data), token) {
		t.Fatal("token exposed in saved credentials or logs")
	}
	snap, _ := s.Snapshot()
	plain, _ := json.Marshal(snap)
	if strings.Contains(string(plain), token) {
		t.Fatal("token exposed in snapshot")
	}
	c.Protocol = WebDAV
	c.Username = "owner"
	if err := s.SaveConnection(c, ""); err == nil {
		t.Fatal("cross-protocol credential reuse")
	}
	must(t, s.SaveConnection(c, "different"))
	snap, _ = s.Snapshot()
	if snap.Config.Backups[0].Enabled {
		t.Fatal("protocol change left backup enabled")
	}
}

func TestLegacyConnection(t *testing.T) {
	s, _, _, _ := fixture(t)
	data, err := os.ReadFile(s.file)
	must(t, err)
	legacy := strings.ReplaceAll(string(data), `"protocol":"webdav",`, "")
	if legacy == string(data) {
		t.Fatal("missing webdav protocol")
	}
	must(t, os.WriteFile(s.file, []byte(legacy), 0600))
	other := new(Service)
	must(t, other.open(filepath.Dir(s.file)))
	snap, _ := other.Snapshot()
	c := snap.Config.Connections[0]
	if c.Protocol != WebDAV {
		t.Fatal(c.Protocol)
	}
	_, err = other.Check(t.Context(), c, "", false)
	must(t, err)
	c.Protocol = AList
	if err := other.SaveConnection(c, ""); err == nil {
		t.Fatal("reused WebDAV password for AList")
	}
}
