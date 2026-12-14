package main

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestWebDAVDirectPut(t *testing.T) {
	const target = "/文 件/preview (1).html"
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPut || r.URL.Path != "/dav"+target {
			t.Errorf("unexpected request: %s %s", r.Method, r.URL.Path)
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		body, _ := io.ReadAll(r.Body)
		switch string(body) {
		case "create":
			if r.Header.Get("If-None-Match") != "*" {
				t.Error("missing create-only condition")
			}
			w.WriteHeader(http.StatusPreconditionFailed)
		case "replace":
			if r.Header.Get("If-None-Match") != "" {
				t.Error("overwrite blocked by create-only condition")
			}
			w.WriteHeader(http.StatusNoContent)
		default:
			t.Errorf("unexpected body %q", body)
		}
	}))
	defer srv.Close()
	base, err := endpoint(srv.URL + "/dav")
	must(t, err)
	d := dav{base: base}
	changed := errors.New("source changed")
	verify := func() error { return changed }
	err = d.upload(t.Context(), target, strings.NewReader("create"), 6, false, verify)
	var failure *davError
	if !errors.As(err, &failure) || failure.code != http.StatusPreconditionFailed {
		t.Fatalf("expected conflict, got %v", err)
	}
	err = d.upload(t.Context(), target, strings.NewReader("replace"), 7, true, verify)
	if !errors.Is(err, changed) {
		t.Fatalf("expected source verification error, got %v", err)
	}
}

func TestSelectedUploadAndCleanup(t *testing.T) {
	s, b, remote, fail := fixture(t)
	must(t, os.Mkdir(remote, 0700))
	ctx := t.Context()
	pick := func(name, value string) string {
		p := filepath.Join(b.Local, name)
		must(t, os.WriteFile(p, []byte(value), 0600))
		return p
	}
	one := pick("新 文件.txt", "first")
	two := pick("two.txt", "second")
	pick("not-selected.txt", "private")
	paths := []string{one, two}
	must(t, os.WriteFile(filepath.Join(remote, "two.txt"), []byte("old"), 0600))
	confirm := func(replace, cancel bool) func([]string) (bool, bool, error) {
		return func(names []string) (bool, bool, error) {
			if !slices.Equal(names, []string{"two.txt"}) {
				t.Fatalf("unexpected conflicts: %v", names)
			}
			return replace, cancel, nil
		}
	}
	check := func(name, expected string) {
		got, err := os.ReadFile(filepath.Join(remote, name))
		must(t, err)
		if string(got) != expected {
			t.Fatalf("%s got %q", name, got)
		}
	}
	id, err := s.uploadSelected(ctx, "c", b.Remote, paths, confirm(false, true))
	must(t, err)
	if id != "" {
		t.Fatal("cancel created task")
	}
	snap, _ := s.Snapshot()
	if len(snap.Tasks) > 0 {
		t.Fatal("cancel recorded batch")
	}
	id, err = s.uploadSelected(ctx, "c", b.Remote, paths, confirm(false, false))
	must(t, err)
	result := finished(t, s)
	if result.ID != id || result.Total != 2 || result.Status != "已完成" || result.UploadConnectionID != "c" {
		t.Fatal(result, s.Files(id))
	}
	if s.Files(id)[1].Status != "跳过" {
		t.Fatal(s.Files(id))
	}
	check("新 文件.txt", "first")
	check("two.txt", "old")
	if _, err := os.Stat(filepath.Join(remote, "not-selected.txt")); !os.IsNotExist(err) {
		t.Fatal("unselected sibling uploaded")
	}
	if len(s.db.Index) != 0 {
		t.Fatal("manual upload changed backup index")
	}
	fail.Store(true)
	retryID, err := s.uploadSelected(ctx, "c", b.Remote, []string{two}, confirm(true, false))
	must(t, err)
	if task := finished(t, s); task.Failed != 1 {
		t.Fatal(task)
	}
	fail.Store(false)
	home := filepath.Dir(s.file)
	s = new(Service)
	must(t, s.open(home))
	must(t, s.Retry(retryID))
	until(t, func() bool { snap, _ := s.Snapshot(); return !active(snap.Tasks[0].Status) })
	check("two.txt", "second")
	s.db.Index[b.ID] = map[string]string{"kept": "1"}
	n, err := s.DeleteRecords([]string{id, id, "bogus"})
	must(t, err)
	if n != 1 || len(s.Files(id)) > 0 {
		t.Fatal("single record deletion failed")
	}
	snap, _ = s.Snapshot()
	if len(snap.Tasks) != 1 || snap.Tasks[0].ID != retryID {
		t.Fatal("unrelated record removed")
	}
	s = new(Service)
	must(t, s.open(home))
	if len(s.db.Config.Backups) != 1 || s.db.Index[b.ID]["kept"] != "1" || len(s.db.Records) != 1 {
		t.Fatal("state not preserved")
	}
	check("two.txt", "second")
	if _, err := os.Stat(two); err != nil {
		t.Fatal(err)
	}
}

func TestCleanExcludesActiveAndRollsBack(t *testing.T) {
	s := new(Service)
	must(t, s.open(t.TempDir()))
	var ids []string
	for _, v := range []string{"等待中", "扫描中", "上传中", "已暂停", "已取消", "部分失败", "已完成"} {
		ids = append(ids, v)
		s.db.Records = append(s.db.Records, &record{Task: Task{ID: v, Status: v}})
	}
	realFile := s.file
	s.file = filepath.Join(t.TempDir(), "blocked")
	must(t, os.Mkdir(s.file, 0700))
	if _, err := s.DeleteRecords(ids); err == nil || len(s.db.Records) != len(ids) {
		t.Fatal("failed write did not restore records")
	}
	s.file = realFile
	n, err := s.DeleteRecords(ids)
	must(t, err)
	snap, _ := s.Snapshot()
	if n != 3 || len(snap.Tasks) != 4 {
		t.Fatal(n, snap.Tasks)
	}
	for _, v := range snap.Tasks {
		if !active(v.Status) {
			t.Fatal(v)
		}
	}
}

func TestAListManualBatch(t *testing.T) {
	srv := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/fs/list":
			fmt.Fprint(w, `{"code":200,"data":{"content":[{"name":"a.txt","is_dir":false},{"name":"c.txt","is_dir":true}],"total":2}}`)
		case "/api/fs/put":
			data, _ := io.ReadAll(r.Body)
			want := map[string]string{"a.txt": "true", "b.txt": "false"}
			if r.Header.Get("Overwrite") != want[string(data)] || !strings.HasSuffix(r.Header.Get("File-Path"), string(data)) {
				t.Error("incorrect file target or overwrite flag", string(data))
			}
			fmt.Fprint(w, `{"code":200}`)
		default:
			t.Errorf("unexpected request %s", r.URL.Path)
			w.WriteHeader(500)
		}
	}))
	defer srv.Close()
	s := new(Service)
	must(t, s.open(t.TempDir()))
	must(t, s.SaveConnection(Connection{ID: "test", Name: "test", URL: srv.URL, Protocol: AList}, "local-secret"))
	var files []string
	for _, file := range []string{"a.txt", "b.txt", "c.txt"} {
		src := filepath.Join(t.TempDir(), file)
		must(t, os.WriteFile(src, []byte(file), 0600))
		files = append(files, src)
	}
	id, err := s.uploadSelected(t.Context(), "test", "/", files, func(names []string) (bool, bool, error) {
		if !slices.Equal(names, []string{"a.txt"}) {
			t.Fatal(names)
		}
		return true, false, nil
	})
	must(t, err)
	result := finished(t, s)
	if result.Status != "已完成" || result.Done != 3 || s.Files(id)[2].Status != "跳过" {
		t.Fatal(result, s.Files(id))
	}
}
