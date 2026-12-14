package main

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"os"
	"path"
	"path/filepath"
	"strings"

	"github.com/egoist/mygo"
)

// Only files selected in the native dialog can enter an upload batch.
func (s *Service) UploadFiles(ctx context.Context, id, dir string) (string, error) {
	// Only the interactive selection and conflict resolution need the page.
	// The queued upload itself runs independently in Go.
	s.interactions.Add(1)
	defer s.interactions.Add(-1)
	if !validPath(dir) {
		return "", errors.New("上传目录无效")
	}
	parent := mygo.CallerWindow(ctx)
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{Parent: parent, Title: "上传文件", ButtonLabel: "上传", Multiple: true})
	if err != nil || len(paths) == 0 {
		return "", err
	}
	return s.uploadSelected(ctx, id, dir, paths, func(names []string) (bool, bool, error) {
		details := strings.Join(names[:min(8, len(names))], "\n")
		if len(names) > 8 {
			details += fmt.Sprintf("\n… 共 %d 个同名文件", len(names))
		}
		result, err := mygo.Dialog.Message(mygo.MessageOptions{
			Parent: parent, Type: mygo.MessageWarning, Title: "发现同名文件",
			Message: fmt.Sprintf("目标目录已有 %d 个同名文件，如何处理？", len(names)),
			Detail:  dir + "\n\n" + details + "\n\n覆盖后可能无法恢复原文件。其他文件将正常上传。",
			Buttons: []string{"跳过同名文件", "覆盖同名文件", "取消上传"}, DefaultButton: 0, CancelButton: 2, DestructiveButtons: []int{1},
		})
		return result.Button == 1, result.Button != 0 && result.Button != 1, err
	})
}

func (s *Service) uploadSelected(ctx context.Context, id, dir string, paths []string, choose func([]string) (overwrite, cancel bool, err error)) (string, error) {
	if len(paths) == 0 {
		return "", nil
	}
	if !validPath(dir) {
		return "", errors.New("上传目录无效")
	}
	dir = path.Clean(dir)
	if dir != "/" {
		dir += "/"
	}
	s.mu.Lock()
	c, ok := connection(s.db.Config, id)
	s.mu.Unlock()
	if !ok {
		return "", errors.New("请选择有效连接")
	}
	entries, err := s.ListCloud(ctx, id, dir)
	if err != nil {
		return "", err
	}
	existing := make(map[string]CloudEntry, len(entries))
	for _, e := range entries {
		existing[strings.ToLower(e.Name)] = e
	}
	r := &record{
		Task:    Task{BackupID: "upload-" + rand.Text(), Name: "上传 · " + filepath.Base(paths[0]), Local: filepath.Dir(paths[0]), Remote: dir, UploadConnectionID: id},
		Sources: map[string]string{}, Overwrite: map[string]bool{},
	}
	if len(paths) > 1 {
		r.Task.Name = fmt.Sprintf("上传 · %s 等 %d 个文件", filepath.Base(paths[0]), len(paths))
	}
	var conflicts []string
	seen := map[string]bool{}
	for _, src := range paths {
		name := filepath.Base(src)
		key := strings.ToLower(name)
		if !filepath.IsAbs(src) || !validName(name) {
			return "", errors.New("所选文件路径无效")
		}
		if seen[key] {
			return "", fmt.Errorf("选中的文件重名，请分批上传：%s", name)
		}
		seen[key] = true
		if !strings.EqualFold(filepath.Dir(src), r.Task.Local) {
			r.Task.Local = "多个本地目录"
		}
		r.Sources[name] = src
		file := FileResult{Path: name, Status: "等待"}
		if info, err := os.Lstat(src); err == nil {
			file.Size = human(info.Size())
		}
		if current, found := existing[key]; found {
			if current.Directory {
				file.Status = "跳过"
				file.Error = "目标位置已有同名文件夹"
			} else {
				conflicts = append(conflicts, name)
			}
		}
		r.Files = append(r.Files, file)
	}
	if len(conflicts) > 0 {
		replace, cancel, err := choose(conflicts)
		if err != nil || cancel {
			return "", err
		}
		for _, name := range conflicts {
			r.Overwrite[name] = replace
		}
		for i, file := range r.Files {
			if overwrite, exists := r.Overwrite[file.Path]; exists && !overwrite {
				r.Files[i].Status = "跳过"
				r.Files[i].Error = "已选择跳过同名文件"
			}
		}
	}
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return "", err
	}
	current, ok := connection(s.db.Config, id)
	if !ok || !current.sameTarget(c) {
		return "", errors.New("目标连接已变更，请重新选择文件")
	}
	if err := s.startUpload(r, false); err != nil {
		return "", err
	}
	return r.Task.ID, nil
}

// Reuse the transfer queue without creating a schedule, walking a folder, or updating the backup index.
func (s *Service) startUpload(r *record, retry bool) error {
	t := r.Task
	if len(r.Sources) == 0 || len(r.Files) == 0 {
		return errors.New("缺少上传文件信息")
	}
	b := Backup{ID: t.BackupID, Name: t.Name, Local: t.Local, Remote: t.Remote, ConnectionID: t.UploadConnectionID, Color: "#1677ff"}
	return s.enqueue(b, r, retry)
}
