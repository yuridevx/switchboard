package main

// Эталоны задания Windows через программу держателя: рабочая папка свободна сразу после «убей», обычный выход Host не снимает его потомков.
import (
	"os"
	"path/filepath"
	"testing"

	"switchboard/keeper/wire"
)

// kinIn — держатель с fakeApp, его потомком и внуком: рабочая папка программы — dir, потомки её унаследовали; flags — ещё флаги держателя.
func kinIn(t *testing.T, dir string, flags ...string) (h heldFile, exited <-chan struct{}, kids []int) {
	t.Helper()
	home := t.TempDir()
	f := newFleet(t)
	t.Cleanup(func() {
		killHolders(home)
		for _, pid := range f.kids() {
			killPid(pid)
			waitGone(pid)
		}
	})
	h, exited, errText := holdWith(t, home, append([]string{"--id", sessID, "--owner", "host", "--cwd", dir}, flags...), "KEEPER_TEST_SAID="+f.srv.URL+"/said", "KEEPER_TEST_APP=kin")
	if h.Port == 0 {
		t.Fatalf("держатель не написал о себе: %s", errText())
	}
	f.b.until(t, "потомок и внук назвали себя", func() bool { return len(f.kids()) == 2 })
	return h, exited, f.kids()
}

// После «убей» рабочая папка программы свободна к кадру выхода: держатель ждёт выхода снятых процессов, а не только пустого задания — о нём
// система сообщает раньше, чем процесс отпустил папку. Источник: снятие машины удаляет папку флота сразу после «убей»; замер — без ожидания
// папка занята 28 раз из 60, поэтому кругов двадцать.
func TestKillFreesWorkingFolder(t *testing.T) {
	for i := range 20 {
		dir := filepath.Join(t.TempDir(), "work")
		if err := os.Mkdir(dir, 0o700); err != nil {
			t.Fatal(err)
		}
		h, _, kids := kinIn(t, dir)
		o, _ := attachHeld(t, h)
		writeFrame(o.c, wire.WireHoldFrameKill, nil)
		_, exit := o.read("")
		err := os.Remove(dir)
		o.c.Close()
		if exit == nil || exit.Left != 0 || err != nil {
			t.Fatalf("круг %d (потомки %v): выход %+v, папка программы не удалена: %v", i, kids, exit, err)
		}
	}
}

// Держатель части (--detach-children), программа вышла сама: её потомки сосчитаны в left и живут после ухода держателя — скрипты и держатели
// сессий переживают смену сборки Host. Точного числа тест не требует: рядом с потомками в задании ещё миг числится conhost.
func TestPlainExitLeavesKinAlive(t *testing.T) {
	h, exited, kids := kinIn(t, t.TempDir(), "--detach-children")
	o, _ := attachHeld(t, h)
	defer o.c.Close()
	writeFrame(o.c, wire.WireHoldFrameClose, nil)
	_, exit := o.read("")
	if exit == nil || exit.Code == nil || *exit.Code != 0 || exit.Left < 2 {
		t.Fatalf("выход: %+v, а должен быть код 0 и left не меньше 2", exit)
	}
	waitChan(t, "держатель вышел", exited)
	for _, pid := range kids {
		if !alive(pid) {
			t.Fatalf("потомок %d снят обычным выходом программы", pid)
		}
	}
}
