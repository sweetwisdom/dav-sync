package main

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
)

func TestWebDAVCloud(t *testing.T) {
	s, b, remote, _ := fixture(t)
	ctx := t.Context()
	must(t, os.MkdirAll(filepath.Join(remote, "子目录"), 0700))
	name := "中文 a+#%.txt"
	must(t, os.WriteFile(filepath.Join(remote, name), []byte("content"), 0600))
	must(t, os.WriteFile(filepath.Join(remote, "子目录", "inner"), []byte("inner"), 0600))
	items, err := s.ListCloud(ctx, "c", b.Remote+"/")
	must(t, err)
	if len(items) != 2 {
		t.Fatal(items)
	}
	for _, f := range items {
		if f.Name == name && (f.Directory || f.Modified == 0 || f.Size != 7) {
			t.Fatal(f)
		}
	}
	d, err := s.target("c")
	must(t, err)
	dest := filepath.Join(t.TempDir(), "local.txt")
	must(t, saveDownload(ctx, d, b.Remote+"/"+name, dest))
	if err := saveDownload(ctx, d, b.Remote+"/missing", dest); err == nil {
		t.Fatal("download of missing file succeeded")
	}
	got, err := os.ReadFile(dest)
	must(t, err)
	if string(got) != "content" {
		t.Fatal(string(got))
	}
	for _, p := range []string{"/", "//", "/..", "/foo/..", "/foo//bar", "/foo/", "/a\\b"} {
		if err := s.DeleteRemote(ctx, "c", p, true, filepath.Base(p)); err == nil {
			t.Fatal("unsafe delete", p)
		}
	}
	folder := b.Remote + "/子目录"
	if s.DeleteRemote(ctx, "c", folder, true, "wrong") == nil || s.DeleteRemote(ctx, "c", folder, false, "") == nil {
		t.Fatal("unconfirmed folder deletion")
	}
	if _, err := os.Stat(filepath.Join(remote, "子目录", "inner")); err != nil {
		t.Fatal(err)
	}
	must(t, s.DeleteRemote(ctx, "c", folder, true, "子目录"))
	must(t, s.DeleteRemote(ctx, "c", b.Remote+"/"+name, false, ""))
	files, err := os.ReadDir(remote)
	must(t, err)
	if len(files) != 0 {
		t.Fatal("unexpected files", files)
	}
}

func TestAListLoginAndFiles(t *testing.T) {
	const password = " sample password "
	var logins, removes atomic.Int32
	var expired atomic.Bool
	CDN := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "" {
			t.Error("token leaked to download host")
		}
		fmt.Fprint(w, "data")
	}))
	defer CDN.Close()
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		reply := func(code int, data any) { json.NewEncoder(w).Encode(map[string]any{"code": code, "data": data}) }
		if r.URL.Path == "/api/auth/login" {
			var input struct{ Username, Password string }
			if r.Method != "POST" || json.NewDecoder(r.Body).Decode(&input) != nil || input.Username != "owner" || input.Password != password {
				reply(401, nil)
				return
			}
			reply(200, map[string]string{"token": fmt.Sprint("session-", logins.Add(1))})
			return
		}
		if r.URL.Path == "/d/文 档/a+.txt" {
			if r.URL.Query().Get("sign") != "a+&" || r.Header.Get("Authorization") != "" {
				t.Error("invalid signed request")
			}
			http.Redirect(w, r, CDN.URL, 302)
			return
		}
		if r.Header.Get("Authorization") != fmt.Sprint("session-", logins.Load()) || expired.Swap(false) {
			reply(401, nil)
			return
		}
		switch r.URL.Path {
		case "/api/me":
			reply(200, map[string]any{"username": "owner"})
		case "/api/fs/list":
			reply(200, map[string]any{"total": 2, "content": []alistEntry{{Name: "a+.txt", Size: 4, Modified: "2026-12-14T10:05:01Z"}, {Name: "目录", Dir: true}}})
		case "/api/fs/get":
			reply(200, alistEntry{Size: 4, Sign: "a+&"})
		case "/api/fs/remove":
			var input struct {
				Dir   string
				Names []string
			}
			if json.NewDecoder(r.Body).Decode(&input) != nil || input.Dir != "/文 档" || len(input.Names) != 1 || (input.Names[0] != "a+.txt" && input.Names[0] != "目录") {
				t.Error("wrong delete target")
			}
			removes.Add(1)
			reply(200, nil)
		case "/api/fs/put":
			data, err := io.ReadAll(r.Body)
			if err != nil || string(data) != "retry content" {
				t.Error("upload was not replayed")
			}
			reply(200, nil)
		default:
			t.Errorf("unexpected route %s", r.URL.Path)
			reply(404, nil)
		}
	}))
	defer srv.Close()
	s := new(Service)
	home := t.TempDir()
	must(t, s.open(home))
	ctx := t.Context()
	c := Connection{ID: "one", URL: srv.URL, Protocol: AList, Username: "owner", Name: "one"}
	if s.SaveConnection(c, "incorrect") == nil {
		t.Fatal("accepted wrong password")
	}
	must(t, s.SaveConnection(c, password))
	items, err := s.ListCloud(ctx, c.ID, "/文 档/")
	must(t, err)
	if len(items) != 2 || items[0].Modified == 0 || !items[1].Directory {
		t.Fatal(items)
	}
	expired.Store(true)
	var wg sync.WaitGroup
	for range 6 {
		wg.Go(func() {
			if _, err := s.ListCloud(ctx, c.ID, "/"); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	if logins.Load() != 2 {
		t.Fatal("login count", logins.Load())
	}
	d, err := s.target(c.ID)
	must(t, err)
	dest := filepath.Join(t.TempDir(), "file")
	must(t, saveDownload(ctx, d, "/文 档/a+.txt", dest))
	got, err := os.ReadFile(dest)
	must(t, err)
	if string(got) != "data" {
		t.Fatal("wrong body")
	}
	if err := s.DeleteRemote(ctx, c.ID, "/文 档/目录", true, ""); err == nil {
		t.Fatal("missing explicit confirmation")
	}
	must(t, s.DeleteRemote(ctx, c.ID, "/文 档/目录", true, "目录"))
	must(t, s.DeleteRemote(ctx, c.ID, "/文 档/a+.txt", false, ""))
	if removes.Load() != 2 {
		t.Fatal(removes.Load())
	}
	b := Backup{ID: "b", Name: "backup", ConnectionID: c.ID, Local: t.TempDir(), Remote: "/", Mode: "手动", Enabled: true, Time: "12:00"}
	must(t, os.WriteFile(filepath.Join(b.Local, "file"), []byte("retry content"), 0600))
	must(t, s.SaveBackup(b))
	expired.Store(true)
	must(t, s.Start("b"))
	if task := finished(t, s); task.Status != "已完成" || logins.Load() != 3 {
		t.Fatal(task, s.Files(task.ID))
	}
	data, err := os.ReadFile(s.file)
	must(t, err)
	if strings.Contains(string(data), password) || strings.Contains(string(data), "session-") {
		t.Fatal("secrets in state")
	}
	s = new(Service)
	must(t, s.open(home))
	_, err = s.Check(ctx, c, "", true)
	must(t, err)
	if logins.Load() != 4 {
		t.Fatal("failed to login on restart")
	}
}
