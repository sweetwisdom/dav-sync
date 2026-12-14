package main

import (
	"bytes"
	"context"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"golang.org/x/net/webdav"
)

func fixture(t *testing.T) (*Service, Backup, string, *atomic.Bool) {
	t.Helper()
	root := t.TempDir()
	handler := &webdav.Handler{Prefix: "/dav", FileSystem: webdav.Dir(root), LockSystem: webdav.NewMemLS()}
	fail := &atomic.Bool{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		user, pass, _ := r.BasicAuth()
		if user != "user" || pass != "private-test-value" {
			w.WriteHeader(401)
			return
		}
		if fail.Load() && r.Method == "PUT" {
			w.WriteHeader(503)
			return
		}
		handler.ServeHTTP(w, r)
	}))
	t.Cleanup(server.Close)
	s := new(Service)
	must(t, s.open(t.TempDir()))
	snap, err := s.Snapshot()
	must(t, err)
	if len(snap.Tasks)+len(snap.Config.Connections)+len(snap.Config.Backups)+len(snap.Logs) != 0 {
		t.Fatal("unexpected seed data")
	}
	c := Connection{ID: "c", Name: "local", URL: server.URL + "/dav/", Username: "user"}
	if _, err := s.Check(t.Context(), c, "bad", false); err == nil || !strings.Contains(err.Error(), "401") {
		t.Fatal(err)
	}
	must(t, s.SaveConnection(c, "private-test-value"))
	_, err = s.Check(t.Context(), c, "", true)
	must(t, err)
	must(t, s.Mkdir(t.Context(), "c", "/文 件#1/"))
	dirs, err := s.Folders(t.Context(), "c", "/")
	must(t, err)
	if len(dirs) != 1 || dirs[0] != "文 件#1" {
		t.Fatal(dirs)
	}
	b := Backup{ID: "b", Name: "folder", ConnectionID: "c", Local: t.TempDir(), Remote: "/文 件#1/sub", Mode: "手动", Enabled: true, Time: "09:00", Exclude: "*.tmp\n.git/"}
	must(t, s.SaveBackup(b))
	return s, b, filepath.Join(root, "文 件#1", "sub"), fail
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}
func until(t *testing.T, check func() bool) {
	t.Helper()
	end := time.Now().Add(12 * time.Second)
	for time.Now().Before(end) {
		if check() {
			return
		}
		time.Sleep(20 * time.Millisecond)
	}
	t.Fatal("timeout")
}
func finished(t *testing.T, s *Service) Task {
	t.Helper()
	var task Task
	until(t, func() bool {
		snap, _ := s.Snapshot()
		if len(snap.Tasks) == 0 {
			return false
		}
		task = snap.Tasks[0]
		return !active(task.Status)
	})
	return task
}

func TestBackup(t *testing.T) {
	s, b, remote, fail := fixture(t)
	file := "hello +%中文.txt"
	src, dst := filepath.Join(b.Local, file), filepath.Join(remote, file)
	must(t, os.WriteFile(src, []byte("v1"), 0600))
	must(t, os.WriteFile(src+".tmp", nil, 0600))
	must(t, os.WriteFile(filepath.Join(b.Local, "empty"), nil, 0600))
	must(t, s.Start(b.ID))
	task := finished(t, s)
	if task.Status != "已完成" || task.Total != 2 {
		t.Fatal(task, s.Files(task.ID))
	}
	if _, err := os.Stat(dst + ".tmp"); !os.IsNotExist(err) {
		t.Fatal("excluded file uploaded")
	}
	data, err := os.ReadFile(s.file)
	must(t, err)
	if strings.Contains(string(data), "private-test-value") {
		t.Fatal("plaintext password stored")
	}
	other := new(Service)
	must(t, other.open(filepath.Dir(s.file)))
	s = other
	must(t, s.Start(b.ID))
	task = finished(t, s)
	if s.Files(task.ID)[0].Status != "跳过" {
		t.Fatal(s.Files(task.ID))
	}
	must(t, os.WriteFile(src, []byte("v222"), 0600))
	fail.Store(true)
	must(t, s.Start(b.ID))
	task = finished(t, s)
	if task.Failed != 1 {
		t.Fatal(task, s.Files(task.ID))
	}
	got, err := os.ReadFile(dst)
	must(t, err)
	if string(got) != "v1" {
		t.Fatal("old version lost")
	}
	fail.Store(false)
	must(t, s.Retry(task.ID))
	if task = finished(t, s); task.Failed != 0 || task.Status != "已完成" {
		t.Fatal(task, s.Files(task.ID))
	}
	must(t, os.Remove(src))
	must(t, s.Start(b.ID))
	finished(t, s)
	got, err = os.ReadFile(dst)
	must(t, err)
	if string(got) != "v222" {
		t.Fatal(string(got))
	}
	snap, _ := s.Snapshot()
	c := snap.Config.Connections[0]
	c.URL += "elsewhere/"
	if _, err := s.Check(t.Context(), c, "", false); err == nil {
		t.Fatal("credential reuse")
	}
	must(t, s.ImportConfig(snap.Config))
	if err := s.Start(b.ID); err == nil {
		t.Fatal("imported backup ran")
	}
}

func TestControlAndSchedule(t *testing.T) {
	s, b, remote, _ := fixture(t)
	content := bytes.Repeat([]byte("abcdefgh"), 1<<17)
	must(t, os.WriteFile(filepath.Join(b.Local, "large"), content, 0600))
	snap, _ := s.Snapshot()
	p := snap.Config.Preferences
	p.Limit = "512 KB/s"
	must(t, s.Settings(p))
	b.Mode = "定时"
	must(t, s.SaveBackup(b))
	now := time.Date(2026, 12, 14, 9, 0, 0, 0, time.Local)
	s.tick(now)
	s.tick(now)
	snap, _ = s.Snapshot()
	if len(snap.Tasks) != 1 {
		t.Fatal(snap.Tasks)
	}
	id := snap.Tasks[0].ID
	until(t, func() bool {
		s.mu.Lock()
		defer s.mu.Unlock()
		j := s.jobs[id]
		return j != nil && j.bytes.Load() > 0
	})
	must(t, s.Control(id, "toggle"))
	snap, _ = s.Snapshot()
	if snap.Tasks[0].Status != "已暂停" {
		t.Fatal(snap.Tasks)
	}
	must(t, s.Control(id, "toggle"))
	must(t, s.Control(id, "cancel"))
	task := finished(t, s)
	files := s.Files(id)
	if task.Status != "已取消" || task.Done != 0 || len(files) != 1 || files[0].Status == "成功" {
		t.Fatal(task, files)
	}
	if _, indexed := s.db.Index[b.ID]["large"]; indexed {
		t.Fatal("cancelled upload recorded in backup index")
	}
	s.tick(now)
	snap, _ = s.Snapshot()
	if len(snap.Tasks) != 1 {
		t.Fatal("daily backup ran twice")
	}

	// A cancelled PUT may leave a partial file. The next backup must replace it.
	p.Limit = "不限速"
	must(t, s.Settings(p))
	s.tick(now.AddDate(0, 0, 1))
	next := finished(t, s)
	files = s.Files(next.ID)
	if next.ID == id || next.Status != "已完成" || len(files) != 1 || files[0].Status != "成功" {
		t.Fatal(next, files)
	}
	got, err := os.ReadFile(filepath.Join(remote, "large"))
	must(t, err)
	if !bytes.Equal(got, content) {
		t.Fatal("next scheduled backup did not restore the complete file")
	}
}

func TestPersistenceAndValidation(t *testing.T) {
	s, b, _, _ := fixture(t)
	if err := s.Remove("connection", b.ConnectionID); err == nil {
		t.Fatal("deleted linked connection")
	}
	b.Remote = "/../outside"
	if err := s.SaveBackup(b); err == nil {
		t.Fatal("accepted unsafe path")
	}
	b.Remote = "/"
	b.Local = filepath.Dir(s.file)
	if err := s.SaveBackup(b); err == nil {
		t.Fatal("accepted credential store as backup source")
	}
	snap, _ := s.Snapshot()
	if snap.Config.Backups[0].Remote == "/" {
		t.Fatal("failed change replaced config")
	}
	c := snap.Config.Connections[0]
	c.URL += "other/"
	must(t, s.SaveConnection(c, "new-password"))
	snap, _ = s.Snapshot()
	if snap.Config.Backups[0].Enabled {
		t.Fatal("changed target without disabling backup")
	}
	must(t, os.WriteFile(s.file, []byte("invalid"), 0600))
	if err := new(Service).open(filepath.Dir(s.file)); err == nil {
		t.Fatal("accepted damaged state")
	}
}

func TestRealtime(t *testing.T) {
	s, b, remote, _ := fixture(t)
	ctx, cancel := context.WithCancel(t.Context())
	defer cancel()
	go s.schedule(ctx)
	b.Mode = "实时"
	must(t, s.SaveBackup(b))
	finished(t, s)
	must(t, os.Mkdir(filepath.Join(b.Local, "new"), 0700))
	src := filepath.Join(b.Local, "new", "file")
	for _, value := range []string{"first", "second"} {
		must(t, os.WriteFile(src, []byte(value), 0600))
		until(t, func() bool {
			data, _ := os.ReadFile(filepath.Join(remote, "new", "file"))
			return string(data) == value
		})
		finished(t, s)
	}
}
