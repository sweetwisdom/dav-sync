package main

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"time"

	"github.com/egoist/mygo"
)

type CloudEntry struct {
	Name      string `json:"name"`
	Directory bool   `json:"directory"`
	Size      int64  `json:"size"`
	Modified  int64  `json:"modified"`
}

func cloudEntry(name string, dir bool, size int64, modified time.Time) CloudEntry {
	entry := CloudEntry{Name: name, Directory: dir, Size: size}
	if !modified.IsZero() {
		entry.Modified = modified.UnixMilli()
	}
	return entry
}

func folderNames(items []CloudEntry) []string {
	var dirs []string
	for _, item := range items {
		if item.Directory {
			dirs = append(dirs, item.Name)
		}
	}
	slices.Sort(dirs)
	return dirs
}

func validName(name string) bool {
	return name != "" && !strings.Contains(name, "/") && validPath("/"+name)
}

func checkRemoteItem(p string) error {
	if !validPath(p) || path.Clean(p) != p || p == "/" || !validName(path.Base(p)) {
		return errors.New("禁止操作根目录或无效路径")
	}
	return nil
}

func (s *Service) ListCloud(ctx context.Context, id, dir string) ([]CloudEntry, error) {
	if !validPath(dir) {
		return nil, errors.New("远程目录无效")
	}
	d, err := s.target(id)
	if err != nil {
		return nil, err
	}
	return d.list(ctx, dir)
}

func removeArgs(p string) map[string]any {
	return map[string]any{"dir": path.Dir(p), "names": []string{path.Base(p)}}
}
func (a alist) remove(ctx context.Context, p string, dir bool) error {
	return a.metadata(ctx, "fs/remove", p, 0, nil)
}
func (d dav) remove(ctx context.Context, p string, dir bool) error {
	if dir {
		p += "/"
	}
	res, err := d.request(ctx, "DELETE", p, nil, 0, nil)
	if err != nil {
		return err
	}
	return res.Body.Close()
}

// Check the current listing before deleting, including the directory flag supplied by the confirmation dialog.
func (s *Service) DeleteRemote(ctx context.Context, id, p string, directory bool, confirmation string) error {
	if err := checkRemoteItem(p); err != nil {
		return err
	}
	if directory && confirmation != path.Base(p) {
		return errors.New("请输入完整文件夹名称以确认递归删除")
	}
	d, err := s.target(id)
	if err != nil {
		return err
	}
	entries, err := d.list(ctx, path.Dir(p))
	if err != nil {
		return err
	}
	found := false
	for _, item := range entries {
		if item.Name != path.Base(p) {
			continue
		}
		if found || item.Directory != directory {
			return errors.New("远程条目类型已变化或重名，请刷新后重试")
		}
		found = true
	}
	if !found {
		return errors.New("找不到该条目，请刷新目录")
	}
	if err := d.remove(ctx, p, directory); err != nil {
		return err
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	s.log("删除远程条目：" + p)
	s.checkpoint()
	return nil
}

func (d dav) download(ctx context.Context, p string, w io.Writer) error {
	res, err := d.request(ctx, "GET", p, nil, 0, map[string]string{"Accept-Encoding": "identity"})
	if err != nil {
		return err
	}
	return copyDownload(res, w)
}

func (a alist) download(ctx context.Context, p string, w io.Writer) error {
	var file alistEntry
	if err := a.metadata(ctx, "fs/get", p, 0, &file); err != nil {
		return err
	}
	if file.Dir {
		return errors.New("请选择文件下载")
	}
	u, err := url.Parse(a.base)
	if err != nil {
		return err
	}
	u.Path += "d" + p
	if file.Sign != "" {
		u.RawQuery = url.Values{"sign": {file.Sign}}.Encode()
	}
	req, err := http.NewRequestWithContext(ctx, "GET", u.String(), nil)
	if err != nil {
		return errors.New("创建下载请求失败")
	}
	req.Header.Set("Accept-Encoding", "identity")
	// Signed file links can redirect to an object store. Never send the API token to a download host.
	downloads := http.Client{Transport: client.Transport, CheckRedirect: func(next *http.Request, previous []*http.Request) error {
		if len(previous) >= 8 || next.URL.User != nil || (next.URL.Scheme != "https" && next.URL.Scheme != "http") || (previous[len(previous)-1].URL.Scheme == "https" && next.URL.Scheme != "https") {
			return http.ErrUseLastResponse
		}
		return nil
	}}
	res, err := downloads.Do(req)
	if err != nil {
		return errors.New("无法下载 AList 文件，请检查网络和访问权限")
	}
	if res.StatusCode == 200 && file.Size >= 0 && res.ContentLength >= 0 && file.Size != res.ContentLength {
		res.Body.Close()
		return errors.New("下载大小与文件信息不一致，请刷新后重试")
	}
	if res.ContentLength < 0 && file.Size >= 0 {
		res.ContentLength = file.Size
	}
	return copyDownload(res, w)
}
func copyDownload(res *http.Response, w io.Writer) error {
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return fmt.Errorf("下载失败（HTTP %d）", res.StatusCode)
	}
	n, err := io.Copy(w, res.Body)
	if err != nil {
		return err
	}
	if res.ContentLength >= 0 && n != res.ContentLength {
		return errors.New("下载不完整")
	}
	return nil
}

func saveDownload(ctx context.Context, d remoteStore, p, dest string) error {
	f, err := os.CreateTemp(filepath.Dir(dest), ".cloudvault-download-*.part")
	if err != nil {
		return err
	}
	defer os.Remove(f.Name())
	err = d.download(ctx, p, f)
	closeErr := f.Close()
	if err != nil {
		return err
	}
	if closeErr != nil {
		return closeErr
	}
	if ctx.Err() != nil {
		return ctx.Err()
	}
	return os.Rename(f.Name(), dest)
}

func (s *Service) DownloadRemote(ctx context.Context, id, p string) (string, error) {
	s.interactions.Add(1)
	defer s.interactions.Add(-1)
	if err := checkRemoteItem(p); err != nil {
		return "", err
	}
	d, err := s.target(id)
	if err != nil {
		return "", err
	}
	name := strings.Map(func(c rune) rune {
		if c < 32 || strings.ContainsRune(`<>:"/\\|?*`, c) {
			return '_'
		}
		return c
	}, path.Base(p))
	if !filepath.IsLocal(name) {
		name = "download"
	}
	dest, err := mygo.Dialog.Save(mygo.SaveDialogOptions{Parent: mygo.CallerWindow(ctx), Title: "下载文件", DefaultPath: name})
	if err != nil || dest == "" {
		return "", err
	}
	if strings.EqualFold(filepath.Clean(dest), s.file) {
		return "", errors.New("不能覆盖应用数据文件")
	}
	if err := saveDownload(ctx, d, p, dest); err != nil {
		return "", err
	}
	return dest, nil
}
