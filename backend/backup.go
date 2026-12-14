package main

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

type remoteStore interface {
	list(context.Context, string) ([]CloudEntry, error)
	download(context.Context, string, io.Writer) error
	remove(context.Context, string, bool) error
	check(context.Context) error
	folders(context.Context, string) ([]string, error)
	mkdir(context.Context, string) error
	ensureDir(context.Context, string) error
	matches(context.Context, string, int64) (bool, error)
	upload(context.Context, string, io.Reader, int64, bool, func() error) error
}

type job struct {
	service          *Service
	ctx              context.Context
	cancel           context.CancelFunc
	paused           chan struct{}
	previous         string
	backup           Backup
	remote           remoteStore
	rec              *record
	bytes            atomic.Int64
	last             int64
	processed, total int64
	sent             int64
	dirs             sync.Map
	retry            bool
}

func (s *Service) busy(id string) bool {
	for _, j := range s.jobs {
		if j.backup.ID == id {
			return true
		}
	}
	return false
}

func (s *Service) Start(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.start(id, nil)
}

func (s *Service) start(id string, r *record) error {
	if r != nil && r.Task.UploadConnectionID != "" {
		return s.startUpload(r, true)
	}
	b, ok := backup(s.db.Config, id)
	if !ok || !b.Enabled {
		return errors.New("备份已删除或停用")
	}
	return s.enqueue(b, r, r != nil)
}

func (s *Service) enqueue(b Backup, r *record, retry bool) error {
	if s.busy(b.ID) {
		return errors.New("该任务已在运行")
	}
	c, ok := connection(s.db.Config, b.ConnectionID)
	if !ok {
		return errors.New("目标连接已删除")
	}
	d, err := s.remote(c, "")
	if err != nil {
		return err
	}
	destination := c.Username + "@" + c.URL
	if c.Protocol == AList {
		destination = "alist:" + c.URL
		if c.Username != "" {
			destination += "\x00" + c.Username
		}
	}
	if retry {
		if r.Task.Local != b.Local || r.Task.Remote != b.Remote || r.Destination != destination {
			return errors.New("原任务的源或目标已改变，请重新执行备份")
		}
	} else {
		if r == nil {
			r = &record{}
		}
		r.Destination = destination
		r.Task = Task{ID: rand.Text(), Name: b.Name, Local: b.Local, Remote: b.Remote, Color: b.Color, ConnectionName: c.Name, BackupID: b.ID}
		if len(r.Sources) > 0 {
			r.Task.UploadConnectionID = b.ConnectionID
			r.Task.Total = len(r.Files)
		}
		s.db.Records = append([]*record{r}, s.db.Records...)
	}
	old := r.Task
	t := &r.Task
	t.StartedAt = time.Now().UnixMilli()
	t.Status = "等待中"
	t.Progress, t.Elapsed, t.Rate, t.Current, t.Error, t.Size = 0, 0, 0, "", "", "0 B"
	t.Done, t.Failed = 0, 0
	if err := s.save(); err != nil {
		r.Task = old
		if !retry {
			s.db.Records = s.db.Records[1:]
		}
		return err
	}
	ctx, cancel := context.WithCancel(context.Background())
	j := &job{ctx: ctx, cancel: cancel, service: s, backup: b, remote: d, rec: r, retry: retry}
	s.jobs[t.ID] = j
	s.log("开始任务：" + b.Name)
	go j.execute()
	return nil
}

func (s *Service) Retry(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	var errs []error
	seen := map[string]bool{}
	for _, r := range s.db.Records {
		if (id != "" && r.Task.ID != id) || r.Task.Failed == 0 || seen[r.Task.BackupID] {
			continue
		}
		seen[r.Task.BackupID] = true
		if err := s.start(r.Task.BackupID, r); err != nil {
			errs = append(errs, err)
		}
	}
	if len(seen) == 0 {
		return errors.New("没有可重试的失败文件")
	}
	return errors.Join(errs...)
}

func (s *Service) Control(id, action string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	j := s.jobs[id]
	if j == nil || j.ctx.Err() != nil {
		return errors.New("任务已经结束")
	}
	t := &j.rec.Task
	switch action {
	case "cancel":
		j.cancel()
	case "toggle":
		if j.paused == nil {
			j.paused = make(chan struct{})
			j.previous = t.Status
			t.Status = "已暂停"
			t.Rate = 0
		} else {
			close(j.paused)
			j.paused = nil
			t.Status = j.previous
		}
	default:
		return errors.New("未知任务操作")
	}
	return nil
}

func (j *job) wait() error {
	s := j.service
	s.mu.Lock()
	pause := j.paused
	s.mu.Unlock()
	if pause != nil {
		select {
		case <-pause:
		case <-j.ctx.Done():
		}
	}
	return j.ctx.Err()
}

func (j *job) phase(status string) {
	if j.paused != nil {
		j.previous = status
	} else {
		j.rec.Task.Status = status
	}
}

func excluded(rules, rel string, dir bool) bool {
	for _, rule := range strings.Split(rules, "\n") {
		rule = strings.TrimSpace(rule)
		if rule == "" || (!dir && strings.HasSuffix(rule, "/")) {
			continue
		}
		rule = strings.TrimSuffix(rule, "/")
		target := rel
		if !strings.Contains(rule, "/") {
			target = path.Base(rel)
		}
		if ok, _ := path.Match(rule, target); ok {
			return true
		}
	}
	return false
}

func human(n int64) string {
	if n < 1024 {
		return fmt.Sprintf("%d B", n)
	}
	if n < 1<<20 {
		return fmt.Sprintf("%.1f KB", float64(n)/1024)
	}
	return fmt.Sprintf("%.2f MB", float64(n)/(1<<20))
}

func (j *job) execute() {
	s := j.service
	s.mu.Lock()
	j.phase("扫描中")
	s.mu.Unlock()
	err := j.run()
	s.mu.Lock()
	defer s.mu.Unlock()
	t := &j.rec.Task
	t.Current = ""
	t.Rate = 0
	t.Elapsed = int((time.Now().UnixMilli() - t.StartedAt) / 1000)
	t.Size = human(j.bytes.Load())
	s.trailing += j.bytes.Load() - j.last
	switch {
	case j.ctx.Err() != nil:
		t.Status = "已取消"
	case err != nil:
		t.Status = "部分失败"
		t.Error = err.Error()
	case t.Failed > 0:
		t.Status = "部分失败"
	default:
		t.Status = "已完成"
		t.Progress = 100
	}
	j.cancel()
	delete(s.jobs, t.ID)
	s.log(t.Name + "：" + t.Status + " " + t.Error)
	s.checkpoint()
}

func (j *job) run() error {
	b, s := j.backup, j.service
	upload := j.rec.Task.UploadConnectionID != ""
	var root *os.Root
	if !upload {
		var err error
		root, err = os.OpenRoot(b.Local)
		if err != nil {
			return err
		}
		defer root.Close()
	}
	files := []FileResult{}
	if j.retry || upload {
		files = slices.Clone(j.rec.Files)
		for i, f := range files {
			if f.Status == "失败" {
				files[i].Status = "等待"
				files[i].Error = ""
			}
		}
	} else {
		err := fs.WalkDir(root.FS(), ".", func(rel string, d fs.DirEntry, e error) error {
			if err := j.wait(); err != nil {
				return err
			}
			if e != nil {
				return e
			}
			if rel == "." {
				return nil
			}
			if excluded(b.Exclude, rel, d.IsDir()) || d.Type()&os.ModeSymlink != 0 || strings.EqualFold(filepath.Join(b.Local, rel), filepath.Dir(s.file)) {
				if d.IsDir() {
					return fs.SkipDir
				}
				return nil
			}
			if d.Type().IsRegular() {
				files = append(files, FileResult{Path: rel, Status: "等待"})
			}
			return nil
		})
		if err != nil {
			return err
		}
	}
	sizes := make([]int64, len(files))
	var work []int
	for i, f := range files {
		if err := j.wait(); err != nil {
			return err
		}
		if f.Status != "等待" {
			continue
		}
		var info os.FileInfo
		if upload {
			info, _ = os.Lstat(j.rec.Sources[f.Path])
		} else {
			info, _ = root.Lstat(f.Path)
		}
		if info != nil {
			sizes[i] = info.Size()
			files[i].Size = human(info.Size())
			j.total += info.Size()
		}
		work = append(work, i)
	}
	s.mu.Lock()
	j.rec.Files = files
	t := &j.rec.Task
	t.Total = len(files)
	t.Done = len(files) - len(work)
	t.Skipped = 0
	for _, f := range files {
		if f.Status == "跳过" {
			t.Skipped++
		}
	}
	j.phase("上传中")
	if !upload && s.db.Index[b.ID] == nil {
		s.db.Index[b.ID] = map[string]string{}
	}
	s.mu.Unlock()
	var wg sync.WaitGroup
	inFlight := map[string]bool{}
	defer wg.Wait()
	for _, i := range work {
		if err := j.wait(); err != nil {
			return err
		}
		select {
		case <-j.ctx.Done():
			return j.ctx.Err()
		case s.slots <- struct{}{}:
		}
		wg.Go(func() {
			defer func() { <-s.slots }()
			rel := files[i].Path
			s.mu.Lock()
			inFlight[rel] = true
			t.Current = rel
			s.mu.Unlock()
			stream := &reader{job: j, count: new(atomic.Int64)}
			status, err := j.transfer(root, rel, stream)
			s.mu.Lock()
			defer s.mu.Unlock()
			delete(inFlight, rel)
			if t.Current == rel {
				t.Current = ""
				for next := range inFlight {
					t.Current = next
					break
				}
			}
			if err != nil {
				if j.ctx.Err() != nil {
					return
				}
				files[i].Error = err.Error()
				status = "失败"
				t.Failed++
				s.log(b.Name + "：" + rel + " " + err.Error())
			}
			files[i].Status = status
			if status == "跳过" {
				t.Skipped++
			}
			t.Done++
			j.processed += sizes[i]
			j.sent += stream.count.Load()
			j.progress()
		})
	}
	return nil
}

func (j *job) progress() {
	t := &j.rec.Task
	if t.Total == 0 {
		return
	}
	t.Progress = 100 * float64(t.Done) / float64(t.Total)
	if j.total > 0 && t.Done < t.Total {
		t.Progress = min(99.9, 100*float64(j.processed+j.bytes.Load()-j.sent)/float64(j.total))
	}
}

func (j *job) ensureDir(dir string) error {
	if dir == "." || dir == "/" {
		return nil
	}
	create, _ := j.dirs.LoadOrStore(dir, sync.OnceValue(func() error {
		if err := j.ensureDir(path.Dir(dir)); err != nil {
			return err
		}
		return j.remote.ensureDir(j.ctx, dir)
	}))
	return create.(func() error)()
}

func stamp(info fs.FileInfo) string {
	return fmt.Sprintf("%d:%d", info.Size(), info.ModTime().UnixNano())
}

func (j *job) transfer(root *os.Root, rel string, stream *reader) (string, error) {
	if err := j.wait(); err != nil {
		return "", err
	}
	manual := j.rec.Task.UploadConnectionID != ""
	if manual {
		src := j.rec.Sources[rel]
		if !filepath.IsAbs(src) || filepath.Base(src) != rel || !validName(rel) {
			return "", errors.New("所选文件路径无效")
		}
		var err error
		root, err = os.OpenRoot(filepath.Dir(src))
		if err != nil {
			return "", err
		}
		defer root.Close()
	}
	info, err := root.Lstat(rel)
	if err != nil {
		return "", err
	}
	if !info.Mode().IsRegular() {
		return "", errors.New("文件类型已改变")
	}
	b, s := j.backup, j.service
	target := path.Join(b.Remote, rel)
	key := stamp(info)
	s.mu.Lock()
	saved := s.db.Index[b.ID][rel]
	s.mu.Unlock()
	if !manual && !j.retry && saved == key {
		if b.Mode == "实时" {
			return "跳过", nil
		}
		same, err := j.remote.matches(j.ctx, target, info.Size())
		if err != nil {
			return "", err
		}
		if same {
			return "跳过", nil
		}
	}
	if !manual {
		if err := j.ensureDir(path.Dir(target)); err != nil {
			return "", err
		}
	}
	f, err := root.Open(rel)
	if err != nil {
		return "", err
	}
	defer f.Close()
	stream.f = f
	err = j.remote.upload(j.ctx, target, stream, info.Size(), !manual || j.rec.Overwrite[rel], func() error {
		if err := j.wait(); err != nil {
			return err
		}
		after, err := root.Lstat(rel)
		if err != nil {
			return err
		}
		if stamp(after) != key || !os.SameFile(info, after) {
			return errors.New("上传期间文件发生变化，请重试")
		}
		return nil
	})
	if err != nil {
		return "", err
	}
	if !manual {
		s.mu.Lock()
		s.db.Index[b.ID][rel] = key
		s.mu.Unlock()
	}
	return "成功", nil
}

type reader struct {
	count *atomic.Int64
	job   *job
	f     io.Reader
}

func (r *reader) Read(p []byte) (int, error) {
	j := r.job
	if err := j.wait(); err != nil {
		return 0, err
	}
	if len(p) > 32<<10 {
		p = p[:32<<10]
	}
	n, err := r.f.Read(p)
	if lim := j.service.limiter; lim != nil && n > 0 {
		if e := lim.WaitN(j.ctx, n); e != nil {
			return 0, e
		}
	}
	j.bytes.Add(int64(n))
	r.count.Add(int64(n))
	return n, err
}
