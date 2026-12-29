package main

import (
	"testing"

	"golang.org/x/sys/windows"
)

// ctrlBreak — сигнал консоли держателю: им Windows останавливает его и при выключении. Держатель — в своей консоли и своей группе, поэтому
// тест встаёт в его консоль.
func ctrlBreak(t *testing.T, pid uint32) {
	t.Helper()
	k32 := windows.NewLazySystemDLL("kernel32.dll")
	k32.NewProc("FreeConsole").Call()
	if ok, _, err := k32.NewProc("AttachConsole").Call(uintptr(pid)); ok == 0 {
		t.Fatalf("консоль держателя %d: %v", pid, err)
	}
	defer k32.NewProc("FreeConsole").Call()
	k32.NewProc("SetConsoleCtrlHandler").Call(0, 1)
	if err := windows.GenerateConsoleCtrlEvent(windows.CTRL_BREAK_EVENT, pid); err != nil {
		t.Fatalf("сигнал держателю %d: %v", pid, err)
	}
}

// Выключение Windows (источник: прод, 15 и 27 дек. — «второе падение» на телефон владельца при каждом выключении): держатели получают сигнал
// раньше службы Keeper. Часть, вышедшая по нему, не падала: второго запуска и строки host_failed нет. Перезапуск по запросу её поднимает.
func TestOsStopOnWindowsIsNotAFall(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("Host работает", running(k, 1))
	h, _ := heldOf(s.home, "host")
	ctrlBreak(t, uint32(h.Holder))
	s.until("Host вышел", func() bool { return s.n("host_exit") == 1 })
	// судит строка выхода, а не счёт запусков: она пишется вместе с решением «упала», а подъём идёт позже
	if s.n("host_exit", "level", "error") != 0 {
		t.Fatalf("выключение сочтено падением: %+v", hostPart(k))
	}
	if r := s.f.ask(map[string]any{"type": "part.restart", "part": "host", "id": "q1"}); r["ok"] != true {
		t.Fatalf("ответ: %v", r)
	}
	s.until("Host поднят по запросу", func() bool { return s.n("host_restart") == 1 && running(k, 1)() })
	if s.n("host_start") != 2 || s.n("host_failed") > 0 {
		t.Fatalf("запусков %d, строк host_failed %d", s.n("host_start"), s.n("host_failed"))
	}
}
