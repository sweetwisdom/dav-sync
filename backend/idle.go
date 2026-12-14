package main

import (
	"log/slog"
	"time"

	"github.com/egoist/mygo"
)

// All state lives on the UI thread. Stopping a timer cannot retract a
// callback already posted to that thread, or a pending WebView2 request.
func manageIdlePage(w *mygo.Window, delay time.Duration, busy func() bool) {
	page := w.Page()
	var timer *time.Timer
	var generation uint64
	cancel := func() {
		generation++
		if timer != nil {
			timer.Stop()
			timer = nil
		}
	}
	visible := func() bool { return w.IsVisible() && !w.IsMinimized() }
	wake := func() {
		if visible() {
			cancel()
			page.Resume()
			page.SetMemoryTarget(mygo.MemoryNormal)
		}
	}
	var suspend func(uint64)
	schedule := func(id uint64) {
		timer = time.AfterFunc(delay, func() {
			mygo.App.WhenReady(func() { suspend(id) })
		})
	}
	suspend = func(id uint64) {
		if id != generation || w.IsDestroyed() || visible() {
			return
		}
		if busy() {
			schedule(id)
			return
		}
		page.Suspend(func(err error) {
			if w.IsDestroyed() {
				return
			}
			if visible() {
				wake()
			} else if id == generation && err != nil {
				slog.Warn("页面挂起失败，保留低内存模式", "error", err)
			}
		})
	}
	w.OnHide(func() {
		cancel()
		page.SetMemoryTarget(mygo.MemoryLow)
		suspend(generation)
	})
	w.OnMinimize(func() {
		cancel()
		page.SetMemoryTarget(mygo.MemoryLow)
		schedule(generation)
	})
	w.OnShow(wake)
	w.OnRestore(wake)
	w.OnClosed(cancel)
}
