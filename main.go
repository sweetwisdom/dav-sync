package main

import (
	"log"

	"github.com/egoist/mygo"
)

// Desktop exposes only the native capabilities used by the demo.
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
	desktop := &Desktop{}
	mygo.Bind(desktop)
	mygo.App.WhenReady(func() {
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
