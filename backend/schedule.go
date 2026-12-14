package main

import (
	"context"
	"io/fs"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/fsnotify/fsnotify"
)

func (s *Service) syncWatchers(old Config) {
	for id, cancel := range s.watchers {
		prev, _ := backup(old, id)
		curr, ok := backup(s.db.Config, id)
		if !ok || prev != curr {
			cancel()
			delete(s.watchers, id)
			delete(s.pending, id)
		}
	}
	for _, b := range s.db.Config.Backups {
		if b.Enabled && b.Mode == "实时" && s.watchers[b.ID] == nil {
			ctx, cancel := context.WithCancel(context.Background())
			s.watchers[b.ID] = cancel
			go s.watch(ctx, b)
		}
	}
}

func (s *Service) watch(ctx context.Context, b Backup) {
	for ctx.Err() == nil {
		err := s.listen(ctx, b)
		if ctx.Err() != nil {
			return
		}
		s.mu.Lock()
		s.log(b.Name + "：监听失败，30 秒后重试。" + err.Error())
		s.mu.Unlock()
		select {
		case <-ctx.Done():
			return
		case <-time.After(30 * time.Second):
		}
	}
}

func (s *Service) listen(ctx context.Context, b Backup) error {
	w, err := fsnotify.NewWatcher()
	if err != nil {
		return err
	}
	defer w.Close()
	add := func(dir string) error {
		return filepath.WalkDir(dir, func(p string, d fs.DirEntry, err error) error {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			if err != nil {
				return err
			}
			if !d.IsDir() {
				return nil
			}
			rel, err := filepath.Rel(b.Local, p)
			if err != nil {
				return err
			}
			if strings.EqualFold(p, filepath.Dir(s.file)) || rel != "." && excluded(b.Exclude, filepath.ToSlash(rel), true) {
				return fs.SkipDir
			}
			return w.Add(p)
		})
	}
	if err := add(b.Local); err != nil {
		return err
	}
	queue := func() {
		s.mu.Lock()
		defer s.mu.Unlock()
		if ctx.Err() == nil {
			s.pending[b.ID] = true
		}
	}
	queue()
	debounce := time.NewTimer(time.Hour)
	debounce.Stop()
	defer debounce.Stop()
	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case err, ok := <-w.Errors:
			if !ok {
				return fs.ErrClosed
			}
			return err
		case ev, ok := <-w.Events:
			if !ok {
				return fs.ErrClosed
			}
			if strings.EqualFold(ev.Name, b.Local) && ev.Has(fsnotify.Remove|fsnotify.Rename) {
				return os.ErrNotExist
			}
			if !ev.Has(fsnotify.Write | fsnotify.Create | fsnotify.Rename | fsnotify.Remove) {
				continue
			}
			dir := false
			if info, err := os.Lstat(ev.Name); err == nil {
				dir = info.IsDir()
			}
			rel, _ := filepath.Rel(b.Local, ev.Name)
			if strings.EqualFold(ev.Name, filepath.Dir(s.file)) || excluded(b.Exclude, filepath.ToSlash(rel), dir) {
				continue
			}
			if dir && ev.Has(fsnotify.Create) {
				if err := add(ev.Name); err != nil && !os.IsNotExist(err) {
					return err
				}
			}
			debounce.Reset(800 * time.Millisecond)
		case <-debounce.C:
			queue()
		}
	}
}

func (s *Service) schedule(ctx context.Context) {
	s.mu.Lock()
	s.syncWatchers(Config{})
	s.mu.Unlock()
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			s.mu.Lock()
			for _, cancel := range s.watchers {
				cancel()
			}
			for _, j := range s.jobs {
				j.cancel()
			}
			s.mu.Unlock()
			return
		case now := <-ticker.C:
			s.tick(now)
		}
	}
}

func (s *Service) tick(now time.Time) {
	s.mu.Lock()
	defer s.mu.Unlock()
	copy(s.rates[:], s.rates[1:])
	s.rates[60] = float64(s.trailing) / (1 << 20)
	s.trailing = 0
	for _, j := range s.jobs {
		t := &j.rec.Task
		if t.Status == "上传中" {
			j.progress()
		}
		t.Elapsed = max(0, int((now.UnixMilli()-t.StartedAt)/1000))
		n := j.bytes.Load()
		t.Rate = float64(n-j.last) / (1 << 20)
		s.rates[60] += t.Rate
		j.last = n
		t.Size = human(n)
	}
	if n := days[s.db.Config.Preferences.History]; n > 0 {
		cutoff := now.AddDate(0, 0, -n).UnixMilli()
		count := len(s.db.Records)
		s.db.Records = slices.DeleteFunc(s.db.Records, func(r *record) bool { return !active(r.Task.Status) && r.Task.StartedAt < cutoff })
		if count != len(s.db.Records) {
			s.checkpoint()
		}
	}
	for _, b := range s.db.Config.Backups {
		if !b.Enabled {
			continue
		}
		if b.Mode == "定时" && now.Format("15:04") == b.Time && s.db.LastRun[b.ID] != now.Format(time.DateOnly) {
			s.db.LastRun[b.ID] = now.Format(time.DateOnly)
			s.pending[b.ID] = true
		}
		if s.pending[b.ID] && !s.busy(b.ID) {
			delete(s.pending, b.ID)
			if err := s.start(b.ID, nil); err != nil {
				s.log(b.Name + "：" + err.Error())
			}
		}
	}
}
