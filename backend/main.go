package main

import (
	"context"
	_ "embed"
	"log"
	"os"
	"path/filepath"
	"slices"
	"sync"
	"time"

	"github.com/egoist/mygo"
)

//go:embed tray.png
var trayIcon []byte

// Desktop provides native window and folder controls.
type Desktop struct {
	window   *mygo.Window
	tray     *mygo.Tray
	resident bool
	quitting bool
	service  *Service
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

func (d *Desktop) ensureTray() {
	if d.tray != nil || d.quitting {
		return
	}
	tray, err := mygo.NewTray(mygo.TrayOptions{
		ID: "cloudvault", Icon: trayIcon, ToolTip: "云栈备份",
		Menu: mygo.NewMenu([]*mygo.MenuItem{
			{Label: "打开云栈备份", Click: func(*mygo.MenuItem, *mygo.Window) { d.show() }},
			mygo.Separator(),
			{Label: "退出", Click: func(*mygo.MenuItem, *mygo.Window) { mygo.App.Quit() }},
		}),
	})
	if err != nil {
		log.Printf("创建托盘失败，保留主窗口：%v", err)
		return
	}
	d.tray = tray
}

func (d *Desktop) removeTray() {
	if d.tray != nil {
		d.tray.Destroy()
		d.tray = nil
	}
}

func (d *Desktop) start(background, resident bool) {
	d.resident = resident
	if background || resident {
		d.ensureTray()
	}
	if !background || d.tray == nil {
		d.show()
	}
}

func (d *Desktop) setResident(enabled bool) {
	d.resident = enabled
	if enabled {
		d.ensureTray()
	} else if d.window == nil || !d.window.IsVisible() {
		d.show()
	} else {
		d.removeTray()
	}
}

func (d *Desktop) secondInstance(args []string, _ string) {
	if !slices.Contains(args, "--background") {
		d.show()
	}
}

func (d *Desktop) show() {
	if d.quitting {
		return
	}
	if d.window == nil {
		w := mygo.NewWindow(mygo.WindowOptions{
			Title: "云栈备份", Width: 1280, Height: 820,
			MinWidth: 760, MinHeight: 600, Hidden: true,
			BackgroundColor: "#f5f7fa",
			TitleBarStyle:   mygo.TitleBarHidden, HideWindowButtons: true,
			TitleBarHeight: 48, StateKey: "main", URL: "/",
		})
		d.window = w
		manageIdlePage(w, 30*time.Second, func() bool { return d.service.interactions.Load() != 0 })
		w.OnClose(func(e *mygo.CloseEvent) {
			if !d.quitting && d.resident && d.tray != nil && d.tray.Visible() {
				e.PreventDefault()
				w.Hide()
			}
		})
	}
	if d.window.IsMinimized() {
		d.window.Restore()
	}
	d.window.Show()
	// Windows can apply the launcher's SW_HIDE to the first ShowWindow.
	// Keep the temporary tray until an explicit open actually succeeds.
	if !d.window.IsVisible() {
		d.window.Show()
	}
	d.window.Focus()
	if !d.resident && d.window.IsVisible() {
		// A one-off background launch must not change the close preference.
		d.removeTray()
	}
}

func main() {
	if os.Getenv("MYGO_GENERATE") == "" && !mygo.App.RequestSingleInstanceLock() {
		return
	}
	ctx, cancel := context.WithCancel(context.Background())
	var scheduler sync.WaitGroup
	service := &Service{}
	desktop := &Desktop{service: service}
	mygo.Bind(desktop, service)
	mygo.App.OnBeforeQuit(func(*mygo.QuitEvent) { desktop.quitting = true })
	mygo.App.OnQuitCanceled(func() { desktop.quitting = false })
	mygo.App.OnQuit(func() {
		cancel()
		desktop.removeTray()
	})
	mygo.App.WhenReady(func() {
		dir, err := os.UserConfigDir()
		if err == nil {
			err = service.open(filepath.Join(dir, "CloudVault"))
		}
		service.initErr = err
		resident := err == nil && service.db.Config.Preferences.Tray
		if err == nil {
			service.onTrayChange = func(enabled bool) {
				mygo.App.WhenReady(func() { desktop.setResident(enabled) })
			}
			scheduler.Go(func() { service.schedule(ctx) })
		}
		mygo.App.OnSecondInstance(desktop.secondInstance)
		desktop.start(err == nil && slices.Contains(os.Args[1:], "--background"), resident)
	})
	err := mygo.App.Run()
	cancel()
	scheduler.Wait()
	if err != nil {
		log.Fatal(err)
	}
}
