package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"golang.org/x/time/rate"
)

type record struct {
	Task        Task
	Files       []FileResult
	Destination string
	Sources     map[string]string `json:",omitempty"`
	Overwrite   map[string]bool   `json:",omitempty"`
}
type database struct {
	Config    Config
	Passwords map[string][]byte
	Records   []*record
	Logs      []string
	Index     map[string]map[string]string
	LastRun   map[string]string
}

type Service struct {
	onTrayChange func(bool)
	interactions atomic.Int32
	mu           sync.Mutex
	db           database
	file         string
	initErr      error
	warning      string
	jobs         map[string]*job
	sessions     map[string]*alistSession
	watchers     map[string]context.CancelFunc
	pending      map[string]bool
	slots        chan struct{}
	limiter      *rate.Limiter
	rates        [61]float64
	trailing     int64
}

func (s *Service) open(dir string) error {
	s.file = filepath.Join(dir, "state.json")
	s.jobs = make(map[string]*job)
	s.sessions = make(map[string]*alistSession)
	s.watchers = make(map[string]context.CancelFunc)
	s.pending = make(map[string]bool)
	s.db = database{Config: Config{Version: 1, Preferences: Preferences{Concurrent: 3, Limit: "不限速", History: "30 天"}}, Passwords: map[string][]byte{}, Index: map[string]map[string]string{}, LastRun: map[string]string{}}
	data, err := os.ReadFile(s.file)
	if err == nil {
		if err = json.Unmarshal(data, &s.db); err != nil {
			return err
		}
		if s.db.Config.Version != 1 || s.db.Passwords == nil || s.db.Index == nil || s.db.LastRun == nil {
			return errors.New("本地数据格式错误")
		}
		for i := range s.db.Config.Connections {
			s.db.Config.Connections[i].normalize()
		}
		if err := validate(s.db.Config); err != nil {
			return err
		}
		for i := range s.db.Config.Connections {
			s.db.Config.Connections[i].Status = "未测试"
		}
		for _, r := range s.db.Records {
			if r == nil {
				return errors.New("本地任务记录格式错误")
			}
			if active(r.Task.Status) {
				r.Task.Status = "已取消"
				r.Task.Error = "上次运行因应用退出而中断"
				r.Task.Rate = 0
				r.Task.Current = ""
			}
		}
	} else if !os.IsNotExist(err) {
		return err
	}
	s.configure()
	return nil
}

func active(status string) bool {
	return slices.Contains([]string{"等待中", "已暂停", "扫描中", "上传中"}, status)
}
func (s *Service) log(text string) {
	s.db.Logs = append(s.db.Logs, time.Now().Format("2006-01-02 15:04:05")+"  "+text)
	if len(s.db.Logs) > 1000 {
		s.db.Logs = s.db.Logs[len(s.db.Logs)-1000:]
	}
}

func (s *Service) save() error {
	if s.initErr != nil {
		return s.initErr
	}
	dir := filepath.Dir(s.file)
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	f, err := os.CreateTemp(dir, ".state-*")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	err = json.NewEncoder(f).Encode(s.db)
	if err == nil {
		err = f.Sync()
	}
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	return os.Rename(f.Name(), s.file)
}
func (s *Service) checkpoint() {
	s.warning = ""
	if err := s.save(); err != nil {
		s.warning = "本地记录保存失败：" + err.Error()
	}
}

func (s *Service) Snapshot() (Snapshot, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.initErr != nil {
		return Snapshot{}, s.initErr
	}
	c := s.db.Config
	c.Backups = slices.Clone(c.Backups)
	c.Connections = slices.Clone(c.Connections)
	out := Snapshot{Config: c, Logs: slices.Clone(s.db.Logs), Rates: slices.Clone(s.rates[:]), Warning: s.warning}
	for _, r := range s.db.Records {
		out.Tasks = append(out.Tasks, r.Task)
	}
	return out, nil
}

func (s *Service) Files(id string) []FileResult {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, r := range s.db.Records {
		if r.Task.ID == id {
			return slices.Clone(r.Files)
		}
	}
	return nil
}

// Remove only the finished rows the user saw when confirming the operation.
func (s *Service) DeleteRecords(ids []string) (int, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	selected := make(map[string]bool, len(ids))
	for _, id := range ids {
		selected[id] = true
	}
	next := s.db
	next.Records = slices.DeleteFunc(slices.Clone(s.db.Records), func(r *record) bool {
		return selected[r.Task.ID] && s.jobs[r.Task.ID] == nil && !active(r.Task.Status)
	})
	count := len(s.db.Records) - len(next.Records)
	if count == 0 {
		return 0, nil
	}
	if err := s.commit(next, fmt.Sprintf("已清理 %d 条任务记录", count)); err != nil {
		return 0, err
	}
	return count, nil
}

var limits = map[string]int{"不限速": 0, "512 KB/s": 512 << 10, "1 MB/s": 1 << 20, "2 MB/s": 2 << 20, "5 MB/s": 5 << 20, "10 MB/s": 10 << 20, "20 MB/s": 20 << 20}
var days = map[string]int{"7 天": 7, "30 天": 30, "90 天": 90, "180 天": 180, "永久保留": 0}

func validate(c Config) error {
	_, okLimit := limits[c.Preferences.Limit]
	_, okHistory := days[c.Preferences.History]
	if c.Version != 1 || !okHistory || !okLimit || c.Preferences.Concurrent < 1 || c.Preferences.Concurrent > 10 {
		return errors.New("配置版本或传输设置无效")
	}
	ids := map[string]bool{}
	for _, v := range c.Connections {
		if v.ID == "" || v.Name == "" || (v.Protocol == WebDAV && v.Username == "") || ids[v.ID] {
			return errors.New("连接信息无效或重复")
		}
		if err := v.validateEndpoint(); err != nil {
			return err
		}
		ids[v.ID] = true
	}
	seen := map[string]bool{}
	for _, b := range c.Backups {
		if b.ID == "" || seen[b.ID] || b.Name == "" || !ids[b.ConnectionID] || !filepath.IsAbs(b.Local) || !validPath(b.Remote) || !slices.Contains([]string{"实时", "定时", "手动"}, b.Mode) {
			return errors.New("请确认备份名称、完整本地路径、目标连接和远程目录")
		}
		if _, err := time.Parse("15:04", b.Time); err != nil {
			return errors.New("定时时间无效")
		}
		for _, rule := range strings.Split(b.Exclude, "\n") {
			if _, err := path.Match(strings.TrimSpace(rule), ""); err != nil {
				return fmt.Errorf("排除规则无效：%s", rule)
			}
		}
		seen[b.ID] = true
	}
	return nil
}
func (s *Service) configure() {
	p := s.db.Config.Preferences
	s.slots = make(chan struct{}, p.Concurrent)
	s.limiter = nil
	if n := limits[p.Limit]; n > 0 {
		s.limiter = rate.NewLimiter(rate.Limit(n), 32<<10)
	}
}

func connection(c Config, id string) (Connection, bool) {
	for _, v := range c.Connections {
		if v.ID == id {
			return v, true
		}
	}
	return Connection{}, false
}
func backup(c Config, id string) (Backup, bool) {
	for _, v := range c.Backups {
		if v.ID == id {
			return v, true
		}
	}
	return Backup{}, false
}

func (c *Connection) normalize() {
	if c.Protocol == "" {
		c.Protocol = WebDAV
	}
}

func (c Connection) validateEndpoint() error {
	u, err := endpoint(c.URL)
	if err != nil {
		return err
	}
	switch c.Protocol {
	case WebDAV:
		return nil
	case AList:
		p := strings.ToLower(strings.TrimRight(u.Path, "/"))
		if strings.HasSuffix(p, "/dav") || strings.HasSuffix(p, "/api") || strings.Contains(p, "/api/") {
			return errors.New("请填写 AList 站点根地址，去掉 /dav 或 API 路径")
		}
		return nil
	default:
		return errors.New("不支持的连接类型")
	}
}

func (c Connection) sameTarget(other Connection) bool {
	return c.Protocol == other.Protocol && c.URL == other.URL && c.Username == other.Username
}

func (s *Service) remote(c Connection, password string) (remoteStore, error) {
	if err := c.validateEndpoint(); err != nil {
		return nil, err
	}
	u, _ := endpoint(c.URL)
	stored := password == ""
	if password == "" {
		old, ok := connection(s.db.Config, c.ID)
		if !ok || !old.sameTarget(c) || len(s.db.Passwords[c.ID]) == 0 {
			return nil, errors.New("请重新输入账号密码")
		}
		raw, err := protect(c, s.db.Passwords[c.ID], true)
		if err != nil {
			return nil, errors.New("无法解密连接凭据，请重新填写")
		}
		password = string(raw)
	}
	if c.Protocol == AList {
		if c.Username != "" {
			session := new(alistSession)
			if stored {
				if s.sessions[c.ID] == nil {
					s.sessions[c.ID] = session
				}
				session = s.sessions[c.ID]
			}
			return alist{base: u.String(), username: c.Username, password: password, session: session}, nil
		}
		// Older connections with no username contain an encrypted API token.
		if strings.ContainsAny(password, " \t\r\n") {
			return nil, errors.New("请只填写 AList Token，不含前缀和空白")
		}
		return alist{base: u.String(), token: password}, nil
	}
	return dav{u, c.Username, password}, nil
}

func (s *Service) Check(ctx context.Context, c Connection, password string, saved bool) (int64, error) {
	c.normalize()
	s.mu.Lock()
	d, err := s.remote(c, password)
	s.mu.Unlock()
	if err != nil {
		return 0, err
	}
	start := time.Now()
	err = d.check(ctx)
	ms := time.Since(start).Milliseconds()
	if saved {
		s.mu.Lock()
		defer s.mu.Unlock()
		for i, v := range s.db.Config.Connections {
			if v == c {
				status := "已连接"
				if err != nil {
					status = "连接失败"
				}
				s.db.Config.Connections[i].Status = status
				s.log(v.Name + "：" + status)
				s.checkpoint()
			}
		}
	}
	return ms, err
}
func (s *Service) target(id string) (remoteStore, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	c, _ := connection(s.db.Config, id)
	return s.remote(c, "")
}
func (s *Service) Folders(ctx context.Context, id, p string) ([]string, error) {
	d, err := s.target(id)
	if err != nil {
		return nil, err
	}
	return d.folders(ctx, p)
}
func (s *Service) Mkdir(ctx context.Context, id, p string) error {
	d, err := s.target(id)
	if err != nil {
		return err
	}
	return d.mkdir(ctx, p)
}

// Config changes are published only after the replacement file is durable.
func (s *Service) commit(next database, msg string) error {
	if err := validate(next.Config); err != nil {
		return err
	}
	old := s.db
	s.db = next
	s.log(msg)
	if err := s.save(); err != nil {
		s.db = old
		return err
	}
	s.warning = ""
	before, after := old.Config.Preferences, next.Config.Preferences
	if before.Concurrent != after.Concurrent || before.Limit != after.Limit {
		s.configure()
	}
	if before.Tray != after.Tray && s.onTrayChange != nil {
		s.onTrayChange(after.Tray)
	}
	s.syncWatchers(old.Config)
	return nil
}

func (s *Service) SaveConnection(c Connection, password string) error {
	c.normalize()
	var verified *alistSession
	if c.Protocol == AList && c.Username != "" && password != "" {
		if err := c.validateEndpoint(); err != nil {
			return err
		}
		u, _ := endpoint(c.URL)
		verified = new(alistSession)
		a := alist{base: u.String(), username: c.Username, password: password, session: verified}
		if _, err := a.authorize(context.Background(), ""); err != nil {
			return err
		}
		c.Status = "已连接"
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, j := range s.jobs {
		if j.backup.ConnectionID == c.ID {
			return errors.New("请等待关联任务结束")
		}
	}
	if _, err := s.remote(c, password); err != nil {
		return err
	}
	next := s.db
	next.Passwords = maps.Clone(next.Passwords)
	if password != "" {
		secret, err := protect(c, []byte(password), false)
		if err != nil {
			return err
		}
		next.Passwords[c.ID] = secret
	}
	old, exists := connection(next.Config, c.ID)
	if exists && !old.sameTarget(c) {
		next.Index = maps.Clone(next.Index)
		next.Config.Backups = slices.Clone(next.Config.Backups)
		for i, b := range next.Config.Backups {
			if b.ConnectionID == c.ID {
				delete(next.Index, b.ID)
				next.Config.Backups[i].Enabled = false
			}
		}
	}
	list := slices.Clone(next.Config.Connections)
	i := slices.IndexFunc(list, func(v Connection) bool { return v.ID == c.ID })
	if i < 0 {
		list = append(list, c)
	} else {
		list[i] = c
	}
	next.Config.Connections = list
	if err := s.commit(next, "保存连接："+c.Name); err != nil {
		return err
	}
	if password != "" {
		delete(s.sessions, c.ID)
		if verified != nil {
			s.sessions[c.ID] = verified
		}
	}
	return nil
}

func (s *Service) SaveBackup(b Backup) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.busy(b.ID) {
		return errors.New("请先结束正在执行的任务")
	}
	if b.Enabled {
		if rel, err := filepath.Rel(filepath.Dir(s.file), b.Local); err == nil && filepath.IsLocal(rel) {
			return errors.New("不能将本应用的数据目录作为备份源")
		}
		if len(s.db.Passwords[b.ConnectionID]) == 0 {
			return errors.New("请先编辑连接并补全密码或 Token")
		}
		info, err := os.Stat(b.Local)
		if err != nil {
			return err
		}
		if !info.IsDir() {
			return errors.New("请选择本地文件夹")
		}
	}
	next := s.db
	list := slices.Clone(next.Config.Backups)
	i := slices.IndexFunc(list, func(v Backup) bool { return v.ID == b.ID })
	if i < 0 {
		list = append(list, b)
	} else {
		prev := list[i]
		if prev.ConnectionID != b.ConnectionID || prev.Remote != b.Remote || prev.Local != b.Local {
			next.Index = maps.Clone(next.Index)
			delete(next.Index, b.ID)
		}
		list[i] = b
	}
	next.Config.Backups = list
	return s.commit(next, "保存备份："+b.Name)
}

func (s *Service) Remove(kind, id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	next := s.db
	if kind == "connection" {
		for _, j := range s.jobs {
			if j.backup.ConnectionID == id {
				return errors.New("请等待关联任务结束")
			}
		}
		for _, b := range next.Config.Backups {
			if b.ConnectionID == id {
				return errors.New("连接仍有关联备份")
			}
		}
		next.Config.Connections = slices.DeleteFunc(slices.Clone(next.Config.Connections), func(v Connection) bool { return v.ID == id })
		next.Passwords = maps.Clone(next.Passwords)
		delete(next.Passwords, id)
	} else if kind == "backup" {
		if s.busy(id) {
			return errors.New("请先结束备份任务")
		}
		next.Config.Backups = slices.DeleteFunc(slices.Clone(next.Config.Backups), func(v Backup) bool { return v.ID == id })
		next.Index = maps.Clone(next.Index)
		delete(next.Index, id)
		next.LastRun = maps.Clone(next.LastRun)
		delete(next.LastRun, id)
	} else {
		return errors.New("未知配置类型")
	}
	if err := s.commit(next, "删除配置："+id); err != nil {
		return err
	}
	if kind == "connection" {
		delete(s.sessions, id)
	}
	return nil
}

func (s *Service) Settings(p Preferences) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	old := s.db.Config.Preferences
	if len(s.jobs) > 0 && (p.Concurrent != old.Concurrent || p.Limit != old.Limit) {
		return errors.New("请等待任务结束后修改传输设置")
	}
	next := s.db
	p.Startup, p.Success, p.Failure = false, false, false
	next.Config.Preferences = p
	return s.commit(next, "已更新偏好设置")
}

func (s *Service) ImportConfig(c Config) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	if len(s.jobs) > 0 {
		return errors.New("请先结束所有任务")
	}
	for i := range c.Backups {
		c.Backups[i].Enabled = false
	}
	for i := range c.Connections {
		c.Connections[i].normalize()
		c.Connections[i].Status = "未测试"
	}
	p := &c.Preferences
	p.Startup, p.Success, p.Failure = false, false, false
	if err := s.commit(database{Config: c, Passwords: map[string][]byte{}, Index: map[string]map[string]string{}, LastRun: map[string]string{}, Records: s.db.Records, Logs: s.db.Logs}, "已导入配置，备份已停用"); err != nil {
		return err
	}
	clear(s.sessions)
	return nil
}
