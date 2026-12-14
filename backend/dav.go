package main

import (
	"context"
	"encoding/xml"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"path"
	"strconv"
	"strings"
	"time"
)

type dav struct {
	base           *url.URL
	user, password string
}

var client = &http.Client{
	CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	Transport: func() *http.Transport {
		tr := http.DefaultTransport.(*http.Transport).Clone()
		tr.ResponseHeaderTimeout = 30 * time.Second
		return tr
	}(),
}

func endpoint(raw string) (*url.URL, error) {
	u, err := url.Parse(raw)
	if err != nil || u.Hostname() == "" || u.User != nil || (u.Scheme != "https" && u.Scheme != "http") || u.RawQuery != "" || u.Fragment != "" || !validPath("/"+u.Path) {
		return nil, errors.New("请输入不含凭据、查询串和片段的服务器地址")
	}
	u.Path = strings.TrimRight(u.Path, "/") + "/"
	u.RawPath = ""
	return u, nil
}

func validPath(p string) bool {
	if !strings.HasPrefix(p, "/") || strings.ContainsAny(p, "\\\x00\r\n") {
		return false
	}
	for _, s := range strings.Split(p, "/") {
		if s == "." || s == ".." {
			return false
		}
	}
	return true
}

func (d dav) address(p string) string {
	u := *d.base
	u.Path += strings.TrimLeft(p, "/")
	return u.String()
}

func (d dav) request(ctx context.Context, method, p string, body io.Reader, size int64, headers map[string]string) (*http.Response, error) {
	if !validPath(p) {
		return nil, errors.New("远程路径无效")
	}
	req, err := http.NewRequestWithContext(ctx, method, d.address(p), body)
	if err != nil {
		return nil, err
	}
	req.SetBasicAuth(d.user, d.password)
	if size >= 0 {
		req.ContentLength = size
	}
	for k, v := range headers {
		req.Header.Set(k, v)
	}
	res, err := client.Do(req)
	if err != nil {
		return nil, err
	}
	if res.StatusCode < 200 || res.StatusCode >= 300 || (res.StatusCode == 207 && method != "PROPFIND") {
		res.Body.Close()
		return nil, &davError{method, res.StatusCode, res.Status}
	}
	return res, nil
}

type davError struct {
	method string
	code   int
	status string
}

func (e *davError) Error() string { return e.method + " 请求失败：" + e.status }

func (d dav) check(ctx context.Context) error {
	_, err := d.propfind(ctx, "/", "0")
	return err
}

func (d dav) folders(ctx context.Context, p string) ([]string, error) {
	items, err := d.list(ctx, p)
	return folderNames(items), err
}

func (d dav) list(ctx context.Context, p string) ([]CloudEntry, error) {
	return d.propfind(ctx, p, "1")
}

func (d dav) propfind(ctx context.Context, p, depth string) ([]CloudEntry, error) {
	ctx, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	const body = `<?xml version="1.0" encoding="utf-8"?><propfind xmlns="DAV:"><prop><resourcetype/><getcontentlength/><getlastmodified/></prop></propfind>`
	p = strings.TrimRight(p, "/") + "/"
	res, err := d.request(ctx, "PROPFIND", p, strings.NewReader(body), int64(len(body)), map[string]string{"Depth": depth, "Content-Type": "application/xml; charset=utf-8"})
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	var doc struct {
		XMLName xml.Name `xml:"multistatus"`
		Items   []struct {
			Href  string `xml:"href"`
			Stats []struct {
				Status   string `xml:"status"`
				Resource *struct {
					Collection *struct{} `xml:"collection"`
				} `xml:"prop>resourcetype"`
				Size     string `xml:"prop>getcontentlength"`
				Modified string `xml:"prop>getlastmodified"`
			} `xml:"propstat"`
		} `xml:"response"`
	}
	if err = xml.NewDecoder(io.LimitReader(res.Body, 32<<20)).Decode(&doc); err != nil {
		return nil, fmt.Errorf("无效的 WebDAV 响应：%w", err)
	}
	root := path.Clean(res.Request.URL.Path)
	found := false
	var out []CloudEntry
	for _, item := range doc.Items {
		ref, err := url.Parse(item.Href)
		if err != nil {
			continue
		}
		full := path.Clean(res.Request.URL.ResolveReference(ref).Path)
		for _, st := range item.Stats {
			if st.Resource == nil || !strings.Contains(st.Status, " 200") {
				continue
			}
			if full == root {
				found = st.Resource.Collection != nil
			} else if path.Dir(full) == root && validName(path.Base(full)) {
				size, _ := strconv.ParseInt(st.Size, 10, 64)
				modified, _ := http.ParseTime(st.Modified)
				out = append(out, cloudEntry(path.Base(full), st.Resource.Collection != nil, size, modified))
			}
			break
		}
	}
	if !found {
		return nil, errors.New("服务器未返回可用的 WebDAV 目录，请检查服务地址和访问权限")
	}
	return out, nil
}

func (d dav) mkdir(ctx context.Context, p string) error {
	res, err := d.request(ctx, "MKCOL", strings.TrimRight(p, "/")+"/", nil, 0, nil)
	if err != nil {
		return err
	}
	return res.Body.Close()
}

func (d dav) ensureDir(ctx context.Context, dir string) error {
	err := d.mkdir(ctx, dir)
	var failure *davError
	if errors.As(err, &failure) && (failure.code == 405 || failure.code == 409 || failure.code == 403) {
		if _, check := d.propfind(ctx, dir, "0"); check == nil {
			return nil
		}
	}
	return err
}

func (d dav) matches(ctx context.Context, target string, size int64) (bool, error) {
	res, err := d.request(ctx, "HEAD", target, nil, 0, nil)
	if err != nil {
		var e *davError
		if errors.As(err, &e) && (e.code == http.StatusNotFound || e.code == 405) {
			return false, nil
		}
		return false, err
	}
	res.Body.Close()
	return res.ContentLength == size, nil
}

func (d dav) upload(ctx context.Context, p string, r io.Reader, size int64, overwrite bool, verify func() error) error {
	if size == 0 {
		r = http.NoBody
	}
	headers := map[string]string{"Content-Type": "application/octet-stream"}
	if !overwrite {
		headers["If-None-Match"] = "*"
	}
	res, err := d.request(ctx, http.MethodPut, p, r, size, headers)
	if err != nil {
		return err
	}
	if err := res.Body.Close(); err != nil {
		return err
	}
	return verify()
}
