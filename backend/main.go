package main

import (
	"context"
	"log"
	"os"
	"path/filepath"

	"github.com/egoist/mygo"
)

// Desktop provides native window and folder controls.
type Desktop struct {
	window *mygo.Window
}

func (d *Desktop) Minimize() { d.window.Minimize() }

func (d *Desktop) ToggleMaximize() { d.window.ToggleMaximize() }

func (d *Desktop) Close() { d.window.Close() }

// ChooseDirectory returns an absolute path, or an empty string on cancellation.
func (d *Desktop) ChooseDirectory() (string, error) {
	paths, err := mygo.Dialog.Open(mygo.OpenDialogOptions{
		Parent: d.window, Title: "选择本地备份文件夹", Directory: true,
	})
	if err != nil || len(paths) == 0 {
		return "", err
	}
	return paths[0], nil
}

func main() {
	if os.Getenv("MYGO_GENERATE") == "" && !mygo.App.RequestSingleInstanceLock() {
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	desktop := &Desktop{}
	service := &Service{}
	mygo.Bind(desktop, service)
	mygo.App.WhenReady(func() {
		dir, err := os.UserConfigDir()
		if err == nil {
			err = service.open(filepath.Join(dir, "CloudVault"))
		}
		service.initErr = err
		if err == nil {
			go service.schedule(ctx)
		}
		desktop.window = mygo.NewWindow(mygo.WindowOptions{
			Title: "云栈备份", Width: 1280, Height: 820,
			MinWidth: 760, MinHeight: 600,
			BackgroundColor: "#f5f7fa",
			TitleBarStyle:   mygo.TitleBarHidden, HideWindowButtons: true,
			TitleBarHeight: 48, StateKey: "main", URL: "/",
		})
	})
	if err := mygo.App.Run(); err != nil {
		log.Fatal(err)
	}
}
