package main

import (
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/egoist/mygo"
	"github.com/egoist/mygo/apptest"
)

func TestMain(m *testing.M) { os.Exit(apptest.Run(m)) }

func onUI(fn func()) {
	done := make(chan struct{})
	mygo.App.WhenReady(func() {
		defer close(done)
		fn()
	})
	<-done
}

func TestBackgroundLaunch(t *testing.T) {
	apptest.Reset()
	d := &Desktop{service: new(Service)}
	onUI(func() {
		d.start(true, false)
		d.secondInstance([]string{"--background"}, "")
		if d.tray == nil || d.window != nil {
			t.Error("background launch should create only the tray")
		}
		d.secondInstance(nil, "")
		w := d.window
		if d.tray != nil || !w.IsVisible() {
			t.Error("one-off tray survived first open")
		}
		w.Minimize()
		d.secondInstance([]string{"--background"}, "")
		if !w.IsMinimized() {
			t.Error("background launch stole focus")
		}
		d.secondInstance(nil, "")
		if w.IsMinimized() || !w.IsFocused() || d.window != w {
			t.Error("expected the original window to be restored and focused")
		}
		w.Close()
		if !w.IsDestroyed() {
			t.Error("default close should exit")
		}
	})
	if len(apptest.Windows()) != 1 {
		t.Fatal("unexpected number of windows")
	}
}

func TestResidentClose(t *testing.T) {
	d := &Desktop{service: new(Service)}
	onUI(func() {
		d.start(false, true)
		defer d.removeTray()
		w := d.window
		w.Close()
		if w.IsVisible() || w.IsDestroyed() || d.tray == nil {
			t.Error("close should hide to tray")
		}
		if !w.Page().IsSuspended() {
			t.Error("close should request suspension immediately")
		}
		d.secondInstance(nil, "")
		if !w.IsVisible() || w.IsDestroyed() || w.Page().IsSuspended() {
			t.Error("hidden window did not return")
		}
		d.setResident(false)
		if d.tray != nil {
			t.Error("tray not removed")
		}
		d.setResident(true)
		d.quitting = true
		w.Close()
		if !w.IsDestroyed() {
			t.Error("explicit quit was intercepted")
		}
	})
}

func TestIdlePageAndBackup(t *testing.T) {
	s, b, remote, _ := fixture(t)
	w := mygo.NewWindow(mygo.WindowOptions{Hidden: true})
	defer w.Destroy()
	checked := make(chan bool, 4)
	onUI(func() {
		manageIdlePage(w, 40*time.Millisecond, func() bool {
			busy := s.interactions.Load() != 0
			select {
			case checked <- busy:
			default:
			}
			return busy
		})
		w.Show()
		w.Minimize()
		w.Restore()
	})
	select {
	case <-checked:
		t.Fatal("stale timer ran after restore")
	case <-time.After(100 * time.Millisecond):
	}
	s.interactions.Add(2)
	w.Hide()
	for range 2 {
		select {
		case busy := <-checked:
			if !busy || w.Page().IsSuspended() {
				t.Fatal("suspended during an interaction")
			}
		case <-time.After(2 * time.Second):
			t.Fatal("idle check not retried")
		}
		s.interactions.Add(-1)
	}
	until(t, w.Page().IsSuspended)
	must(t, os.WriteFile(filepath.Join(b.Local, "hidden.txt"), []byte("backup"), 0600))
	must(t, s.Start(b.ID))
	finished(t, s)
	data, err := os.ReadFile(filepath.Join(remote, "hidden.txt"))
	must(t, err)
	if string(data) != "backup" || !w.Page().IsSuspended() {
		t.Fatal("Go backup should finish without waking the page")
	}
	w.Show()
	if w.Page().IsSuspended() {
		t.Fatal("page did not resume")
	}
}

func TestTraySettingsDuringBackup(t *testing.T) {
	s := new(Service)
	dir := t.TempDir()
	must(t, s.open(dir))
	p := s.db.Config.Preferences
	s.jobs["running"] = &job{}
	slots := s.slots
	var changes []bool
	s.onTrayChange = func(v bool) { changes = append(changes, v) }
	p.Tray = true
	must(t, s.Settings(p))
	p.Limit = "512 KB/s"
	if s.Settings(p) == nil || s.slots != slots || len(changes) != 1 || !changes[0] {
		t.Fatal("tray change must not reconfigure transfers")
	}
	reopened := new(Service)
	must(t, reopened.open(dir))
	if !reopened.db.Config.Preferences.Tray {
		t.Fatal("lost tray preference")
	}
	config := reopened.db.Config
	config.Preferences.Tray = false
	delete(s.jobs, "running")
	must(t, s.ImportConfig(config))
	if len(changes) != 2 || changes[1] {
		t.Fatal("import did not apply tray preference")
	}
}
