package main

import (
	"fmt"
	"os"
	"path/filepath"
	"syscall"
	"testing"
	"time"
)

// Папка флота названа через символьную ссылку, а запись о живом процессе называет настоящий путь файла: пути сверяются настоящие —
// папка сборки под живым процессом цела.
func TestBuildFolderStaysWhenFleetFolderIsALink(t *testing.T) {
	s := newStand(t)
	actual := s.home
	s.home = filepath.Join(t.TempDir(), "link")
	if err := os.Symlink(actual, s.home); err != nil {
		t.Fatal(err)
	}
	s.f.setPlan(s.f.hostPlan(1, "ok", map[string]string{"node_modules/claude": "claude"}))
	k := s.start()
	s.until("Host сборки 1 работает", running(k, 1))
	h, _ := sessionNaming(t, s.home, filepath.Join(actual, "host", "1", "node_modules", "claude"))
	s.f.setPlan(s.f.hostPlan(2, "ok", nil))
	s.done()
	if !running(k, 2)() || !isFile(filepath.Join(actual, "host", "1", "node_modules", "claude")) || !alive(h.Pid) || s.n("cleanup", "builds", 2, "programs", 2, "removed", 0, "held", 4) == 0 {
		t.Fatal("папка сборки под живым процессом удалена: папка флота — ссылка, запись называет настоящий путь: " + journalText(s.home))
	}
}

// Держатель стартует: замок записи взят, записи о процессе ещё нет — чьи папки он держит, неизвестно, не удаляется ничего; замок
// отпущен — следующее исполнение плана чистит.
func TestStartingHolderKeepsEverything(t *testing.T) {
	hiddenHolder(t, time.Now().UnixMilli(), "держатель стартует")
}

// Держатель старше срока запуска, а записи о нём нет: папки держит так же, но назван другим словом — сам он записи уже не напишет.
// чьё: тикет pmx6r0757-w1145 — на рабочей машине такой замок три дня звался стартующим.
func TestHolderWithoutRecordIsNamed(t *testing.T) {
	hiddenHolder(t, time.Now().Add(-time.Hour).UnixMilli(), "держатель жив с")
}

func hiddenHolder(t *testing.T, start int64, word string) {
	t.Helper()
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("Host сборки 1 работает", running(k, 1))
	lock, err := os.OpenFile(filepath.Join(s.home, "procs", fmt.Sprintf("%s.%d.lock", sessID, start)), os.O_CREATE|os.O_RDWR, 0o600)
	if err == nil {
		err = syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB)
	}
	if err != nil {
		t.Fatal(err)
	}
	s.f.setPlan(s.f.hostPlan(2, "ok", nil))
	s.done()
	if !running(k, 2)() || !isFile(buildDir(s.home, "1")) || !s.line("cleanup_held", word) {
		t.Fatal("при занятом замке без записи папка прежней сборки удалена: " + journalText(s.home))
	}
	lock.Close()
	s.done()
	if isFile(buildDir(s.home, "1")) || !isFile(lock.Name()) {
		t.Fatal("после отпущенного замка папка прежней сборки осталась — или убран файл замка без записи")
	}
}
