package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"switchboard/keeper/hold"
	"switchboard/keeper/wire"
)

// Замок «один Host на папку данных»: папку данных уже держит другой держатель — второй запуск Host отказывает словом locked, процесс Host
// не запущен, часть failed с этим словом; замок свободен — следующая сборка плана встаёт.
func TestSecondHostOnSameDataFolderRefusedLocked(t *testing.T) {
	s := newStand(t)
	data := filepath.Join(s.home, "host", "data")
	if err := os.MkdirAll(data, 0o700); err != nil {
		t.Fatal(err)
	}
	first, exited, said := holdWith(t, s.home, []string{"--id", sessID, "--owner", "host", "--lock", filepath.Join(data, "host.lock")}, "KEEPER_TEST_OWNER_WAIT=1h")
	if first.Port == 0 {
		t.Fatalf("первый держатель папки данных не запустился: %s", said())
	}
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("Host failed", func() bool { return s.n("host_failed") > 0 })
	if v := stateOf(k); v.Host.State != "failed" || !strings.Contains(v.Host.Why, "locked") || s.n("host_start") != 0 || fileExists(filepath.Join(data, "env.json")) {
		t.Fatalf("второй Host на занятой папке данных: состояние %+v, запусков %d: %s", v.Host, s.n("host_start"), journalText(s.home))
	}
	o, _ := attachHeld(t, first)
	hold.WriteFrame(o.c, 'c', nil)
	if _, exit := o.read(""); exit == nil {
		t.Fatal("первый держатель не отдал выход")
	}
	o.c.Close()
	waitChan(t, "первый держатель вышел", exited)
	s.f.setPlan(s.f.hostPlan(2, "ok", nil))
	s.done()
	if !running(k, 2)() || s.n("host_start") != 1 {
		t.Fatalf("замок свободен, а Host сборки 2 не встал: %+v: %s", stateOf(k).Host, journalText(s.home))
	}
}

// Версия программы holder сменилась: держатель сессии, запущенный файлом прежней версии, называет в записи свой путь — папку прежней
// версии чистка не трогает, пока он жив; Host при этом встал под держателем новой версии. Держатель вышел — следующее исполнение плана
// папку убирает.
func TestHolderFolderStaysWhileSessionHolderRunsFromIt(t *testing.T) {
	s := newStand(t)
	me, _ := os.ReadFile(self())
	plan := func(version string) map[string]any {
		holder := s.f.program(wire.WireProgramNameHolder, version)
		return s.f.partsPlan(1, s.f.keeperPart("k1", 0, me), s.f.hostPart("h1", 1, "session", holder), holder)
	}
	file := func(version string) string {
		return filepath.Join(s.home, "programs", wire.WireProgramNameHolder, version, exe(wire.WireProgramNameHolder))
	}
	s.f.setPlan(plan("1"))
	k := s.start()
	s.until("Host запустил держателя сессии", func() bool { return s.f.saidHas("session") })
	s.done()
	sess, ok := heldOf(s.home, sessID)
	if !ok || len(sess.Programs) == 0 || sess.Programs[0].Path != file("1") {
		t.Fatalf("держатель сессии запущен не программой holder плана: %+v", sess)
	}
	// чистка первого исполнения плана могла застать старт держателя сессии — замок взят, записи ещё нет — и остановиться целиком: это её
	// правило. Счёт — от барьера, за которым запись держателя сессии уже есть.
	held := s.n("cleanup_held")
	s.f.setPlan(plan("2"))
	s.done()
	host, _ := heldOf(s.home, "host")
	if hostPart(k).State != "ready" || len(host.Programs) == 0 || host.Programs[0].Path != file("2") {
		t.Fatalf("Host не встал под держателем новой версии: %+v: %s", host, journalText(s.home))
	}
	// ещё одна смена версии: одна и та же чистка оставляет папку, из которой идёт держатель сессии, и убирает папку, из которой не идёт никто
	s.f.setPlan(plan("3"))
	s.done()
	if host, _ = heldOf(s.home, "host"); hostPart(k).State != "ready" || len(host.Programs) == 0 || host.Programs[0].Path != file("3") {
		t.Fatalf("Host не встал под держателем версии 3: %+v: %s", host, journalText(s.home))
	}
	if s.n("cleanup_held") != held {
		t.Fatal("чистка остановлена целиком, а не удержала одну папку: " + journalText(s.home))
	}
	if !fileExists(file("1")) || !alive(sess.Pid) {
		t.Fatal("папка прежней версии holder удалена при живом держателе сессии из неё: " + journalText(s.home))
	}
	if fileExists(filepath.Dir(file("2"))) {
		t.Fatal("папка версии holder, из которой никто не идёт, осталась: " + journalText(s.home))
	}
	o, _ := attachHeld(t, sess)
	hold.WriteFrame(o.c, wire.WireHoldFrameClose, nil)
	if _, exit := o.read(""); exit == nil {
		t.Fatal("процесс сессии не отдал выход")
	}
	o.c.Close()
	// держатель сессии — не потомок теста: его выход — сигнал ОС
	if gone, err := hold.WaitGone(int(sess.Holder), 30*time.Second); !gone {
		t.Log(err)
		t.Fatal("держатель сессии не вышел после подтверждённого выхода процесса")
	}
	s.done()
	if fileExists(filepath.Dir(file("1"))) || !fileExists(file("3")) {
		t.Fatal("папка прежней версии holder осталась после выхода её держателя — или убрана папка версии плана: " + journalText(s.home))
	}
}
