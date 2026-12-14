package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"
)

type alist struct {
	base, token        string
	username, password string
	session            *alistSession
}

type alistSession struct {
	mu    sync.Mutex
	token string
}

var errAuth = errors.New("AList 登录已失效，请编辑连接并重新填写账号密码")

// Only the token is cached. Concurrent jobs share a single refresh for a rejected token.
func (a alist) authorize(ctx context.Context, rejected string) (string, error) {
	if a.session == nil {
		return a.token, nil
	}
	s := a.session
	s.mu.Lock()
	defer s.mu.Unlock()
	if s.token != "" && s.token != rejected {
		return s.token, nil
	}
	s.token = ""
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	body, err := json.Marshal(map[string]string{"username": a.username, "password": a.password})
	if err != nil {
		return "", err
	}
	req, err := http.NewRequestWithContext(ctx, "POST", a.base+"api/auth/login", bytes.NewReader(body))
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", "application/json")
	var result struct {
		Token string `json:"token"`
	}
	if err := sendAList(req, &result); err != nil {
		return "", err
	}
	if result.Token == "" {
		return "", errors.New("AList 未返回登录凭据，请检查账号和验证方式")
	}
	s.token = result.Token
	return s.token, nil
}

type alistEntry struct {
	Name     string `json:"name"`
	Dir      bool   `json:"is_dir"`
	Size     int64  `json:"size"`
	Modified string `json:"modified"`
	Sign     string `json:"sign"`
}

var errMissing = errors.New("远程路径不存在")

// AList reports application failures in JSON even when HTTP returns 200.
func (a alist) call(req *http.Request, result any) error {
	token, err := a.authorize(req.Context(), "")
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", token)
	err = sendAList(req, result)
	if !errors.Is(err, errAuth) || a.session == nil {
		return err
	}
	token, err = a.authorize(req.Context(), token)
	if err != nil {
		return err
	}
	retry := req.Clone(req.Context())
	if req.Body != nil && req.Body != http.NoBody {
		if req.GetBody == nil {
			return errAuth
		}
		retry.Body, err = req.GetBody()
		if err != nil {
			return err
		}
	}
	retry.Header.Set("Authorization", token)
	return sendAList(retry, result)
}

func sendAList(req *http.Request, result any) error {
	req.Header.Set("Accept", "application/json")
	res, err := client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	var envelope struct {
		Code    int             `json:"code"`
		Message string          `json:"message"`
		Data    json.RawMessage `json:"data"`
	}
	err = json.NewDecoder(io.LimitReader(res.Body, 8<<20)).Decode(&envelope)
	route := req.URL.Path
	msg := strings.ToLower(envelope.Message)
	if strings.HasSuffix(route, "/auth/login") && (res.StatusCode != 200 || envelope.Code != 200) {
		if strings.Contains(msg, "otp") || strings.Contains(msg, "2fa") {
			return errors.New("此账号需要二次验证，当前仅支持账号密码登录")
		}
		return fmt.Errorf("AList 登录失败，请检查地址、账号和密码（HTTP %d，业务码 %d）", res.StatusCode, envelope.Code)
	}
	if res.StatusCode == 401 || envelope.Code == 401 {
		return errAuth
	}
	if envelope.Code != 200 && (strings.Contains(msg, "token") || strings.Contains(msg, "login")) {
		return errAuth
	}
	if res.StatusCode == 403 || envelope.Code == 403 {
		return fmt.Errorf("AList 无权访问 %s，请检查账号权限", route)
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return fmt.Errorf("AList %s 请求失败：%s", route, res.Status)
	}
	if err != nil || envelope.Code == 0 {
		return fmt.Errorf("AList %s 返回格式错误，请检查站点根地址", route)
	}
	if envelope.Code != 200 {
		if strings.HasSuffix(route, "/fs/get") && (envelope.Code == 404 || strings.Contains(msg, "object not found") || strings.Contains(msg, "file not found") || strings.Contains(msg, "no such file") || strings.Contains(msg, "不存在")) {
			return errMissing
		}
		// Never copy untrusted server messages, which may contain credentials or signed URLs, into the task log.
		return fmt.Errorf("AList %s 失败（业务码 %d），请检查路径和存储权限", route, envelope.Code)
	}
	if result == nil {
		return nil
	}
	if len(envelope.Data) == 0 || string(envelope.Data) == "null" || json.Unmarshal(envelope.Data, result) != nil {
		return fmt.Errorf("AList %s 返回数据无效", route)
	}
	return nil
}

func (a alist) metadata(ctx context.Context, route, p string, page int, out any) error {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	method := http.MethodGet
	var body io.Reader
	if route != "me" {
		if !validPath(p) {
			return errors.New("远程路径无效")
		}
		method = http.MethodPost
		args := map[string]any{"path": p, "password": ""}
		if route == "fs/remove" {
			args = removeArgs(p)
		}
		if route == "fs/list" {
			args["page"] = page
			args["per_page"] = 200
			args["refresh"] = true
		}
		data, err := json.Marshal(args)
		if err != nil {
			return err
		}
		body = bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(ctx, method, a.base+"api/"+route, body)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	return a.call(req, out)
}

func (a alist) check(ctx context.Context) error {
	var user struct {
		Username string `json:"username"`
		Role     int    `json:"role"`
	}
	if err := a.metadata(ctx, "me", "", 0, &user); err != nil {
		return err
	}
	if user.Username == "" || user.Role == 1 || user.Username == "guest" {
		return errors.New("AList 未识别登录账号，请检查账号和密码")
	}
	return nil
}

func (a alist) folders(ctx context.Context, p string) ([]string, error) {
	items, err := a.list(ctx, p)
	return folderNames(items), err
}

func (a alist) list(ctx context.Context, p string) ([]CloudEntry, error) {
	var items []CloudEntry
	count := 0
	for page := 1; ; page++ {
		var listing struct {
			Content []alistEntry `json:"content"`
			Total   int          `json:"total"`
		}
		if err := a.metadata(ctx, "fs/list", p, page, &listing); err != nil {
			return nil, err
		}
		for _, f := range listing.Content {
			if validName(f.Name) {
				modified, _ := time.Parse(time.RFC3339, f.Modified)
				items = append(items, cloudEntry(f.Name, f.Dir, f.Size, modified))
			}
		}
		count += len(listing.Content)
		if count >= listing.Total {
			break
		}
		if len(listing.Content) == 0 {
			return nil, errors.New("AList 目录分页不完整，请刷新重试")
		}
	}
	return items, nil
}

func (a alist) mkdir(ctx context.Context, p string) error {
	return a.metadata(ctx, "fs/mkdir", p, 0, nil)
}

func (a alist) ensureDir(ctx context.Context, p string) error {
	var item alistEntry
	err := a.metadata(ctx, "fs/get", p, 0, &item)
	if errors.Is(err, errMissing) {
		return a.mkdir(ctx, p)
	}
	if err != nil {
		return err
	}
	if !item.Dir {
		return errors.New("远程目录已被同名文件占用：" + p)
	}
	return nil
}

func (a alist) matches(ctx context.Context, p string, size int64) (bool, error) {
	var item alistEntry
	err := a.metadata(ctx, "fs/get", p, 0, &item)
	if errors.Is(err, errMissing) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return !item.Dir && item.Size == size, nil
}

func (a alist) upload(ctx context.Context, p string, r io.Reader, size int64, overwrite bool, verify func() error) error {
	if !validPath(p) {
		return errors.New("远程路径无效")
	}
	if size == 0 {
		r = http.NoBody
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPut, a.base+"api/fs/put", r)
	if err != nil {
		return err
	}
	req.ContentLength = size
	if stream, ok := r.(*reader); ok {
		if src, ok := stream.f.(io.ReaderAt); ok {
			req.GetBody = func() (io.ReadCloser, error) {
				return io.NopCloser(&reader{job: stream.job, count: stream.count, f: io.NewSectionReader(src, 0, size)}), nil
			}
		}
	}
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("File-Path", strings.ReplaceAll(url.QueryEscape(p), "+", "%20"))
	req.Header.Set("Overwrite", strconv.FormatBool(overwrite))
	if err := a.call(req, nil); err != nil {
		return err
	}
	return verify()
}
