package main

// Эталон «программа живого процесса» (поток 7, шаг 3 потока 2 — программы). Программа плана стоит в папке
// <папка флота>/programs/<имя>/<версия>/<имя>; план сменил версию — папку прежней держит запись о живом процессе, которая называет её
// путь; процесс вышел — следующее исполнение плана папку убирает. Живая запись без programs — не удаляется ничего.
import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"

	"switchboard/keeper/wire"
)

// programPlan — план: Host сборки 1 и программа claude этой версии, нужная части host.
func programPlan(f *fleet, version string) map[string]any {
	me, _ := os.ReadFile(self())
	claude := f.program(wire.WireProgramNameClaude, version)
	return f.partsPlan(1, f.keeperPart("k1", 0, me), f.hostPart("h1", 1, "ok", claude), claude)
}

// programFile — файл программы claude этой версии в папке флота.
func programFile(home, version string) string {
	return filepath.Join(home, "programs", wire.WireProgramNameClaude, version, binName(wire.WireProgramNameClaude))
}

// executed — барьер: план флота исполнен целиком. Первый вопрос берёт план, второй — доказывает, что взятый до него исполнен.
func (s *stand) executed() {
	s.t.Helper()
	s.done()
}

// programStand — Keeper исполнил план с программой версии 1: она стоит в папке программ.
func programStand(t *testing.T) (*stand, keeperHandle) {
	t.Helper()
	s := newStand(t)
	s.f.setPlan(programPlan(s.f, "1"))
	k := s.start()
	s.until("Host сборки 1 готов", partIs(k, "ready"))
	s.executed()
	if b, err := os.ReadFile(programFile(s.home, "1")); err != nil || string(b) != "claude 1" {
		t.Fatalf("программа плана не стоит в папке программ: %q, %v", b, err)
	}
	return s, k
}

func TestProgramOfLiveProcessStaysUntilItExits(t *testing.T) {
	s, _ := programStand(t)
	// процесс сессии под держателем: его запись называет программу версии 1
	h, exited := sessionNaming(t, s.home, programFile(s.home, "1"))
	s.f.setPlan(programPlan(s.f, "2"))
	s.executed()
	if !isFile(programFile(s.home, "2")) {
		t.Fatal("программа новой версии не встала")
	}
	if !isFile(programFile(s.home, "1")) || !alive(h.Pid) {
		t.Fatal("папка программы, которую называет запись о живом процессе, удалена")
	}
	o, _ := attachHeld(t, h)
	writeFrame(o.c, wire.WireHoldFrameClose, nil)
	if _, exit := o.read(""); exit == nil {
		t.Fatal("процесс сессии не отдал выход")
	}
	o.c.Close()
	waitChan(t, "держатель сессии вышел", exited)
	s.executed()
	if isFile(filepath.Dir(programFile(s.home, "1"))) {
		t.Fatal("папка прежней версии программы осталась после выхода процесса и следующего исполнения плана")
	}
	if !isFile(programFile(s.home, "2")) {
		t.Fatal("папка версии, названной планом, удалена")
	}
}

// Живая запись без programs (её писал прежний держатель): чью папку держит её процесс, неизвестно — не удаляется ничего.
//
// Прежняя форма: запись держателя без программ. Уйдёт вместе с кодом перехода.
func TestLiveRecordWithoutProgramsKeepsAllProgramFolders(t *testing.T) {
	s, _ := programStand(t)
	h, _ := holdApp(t, s.home, sessID, "host", "KEEPER_TEST_OWNER_WAIT=1h")
	file := filepath.Join(s.home, "procs", wire.WireProcFileRecord(wire.WireProcRecord{Id: h.Id}))
	var rec map[string]any
	b, _ := os.ReadFile(file)
	json.Unmarshal(b, &rec)
	delete(rec, "programs")
	b, _ = json.Marshal(rec)
	os.WriteFile(file, b, 0o600)
	s.f.setPlan(programPlan(s.f, "2"))
	s.executed()
	if !isFile(programFile(s.home, "2")) {
		t.Fatal("программа новой версии не встала")
	}
	if !isFile(programFile(s.home, "1")) || !alive(h.Pid) {
		t.Fatal("при живой записи без programs папка программы удалена")
	}
}

// sessionNaming — держатель сессии с fakeApp, запись которого называет программу claude версии 1 по этому пути.
func sessionNaming(t *testing.T, home, path string) (heldFile, <-chan struct{}) {
	t.Helper()
	h, exited, errText := holdWith(t, home, []string{"--id", sessID, "--owner", "host", "--program", wire.WireProgramNameClaude + ",1," + path}, "KEEPER_TEST_OWNER_WAIT=1h")
	if h.Port == 0 || len(h.Programs) != 2 || h.Programs[1].Path != path {
		t.Fatalf("держатель сессии: запись %+v, %s", h, errText())
	}
	return h, exited
}
