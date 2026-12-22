package main

// Эталон «старое рядом: запись Host прежнего протокола», вторая ветка (поток 7 потоку 3): прежний Host глух — по остановке своего
// держателя не выходит. Чьё: код (решение потока 3): за предел остановки держатель снимается жёстко, ОС снимает Host вместе с ним, и только
// потом Host поднимается обычной цепочкой — Host на машине один; держатель сессии при этом жив. Первая ветка —
// TestOldHostRecordIsTakenDownBeforeNewHost.
import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
	"time"
)

// Прежняя форма: запись держателя без номера протокола — последнее снятие на флоте 4 дек. 2026. Уйдёт вместе с кодом перехода.
func TestDeafOldHostIsTakenDownHardBeforeNewHost(t *testing.T) {
	s := newStand(t)
	session, _ := holdApp(t, s.home, sessID, "host", "KEEPER_TEST_OWNER_WAIT=1h")
	old, oldExited := holdApp(t, s.home, "host", "keeper", "KEEPER_TEST_APP=deaf")
	// запись, какой её писал прежний держатель: без номера протокола, метки старта и метки загрузки
	b, _ := json.Marshal(map[string]any{"id": "host", "owner": "keeper", "pid": old.Pid, "holder": old.Holder, "port": old.Port, "key": old.Key, "tag": "7"})
	os.WriteFile(filepath.Join(s.home, "procs", "host.json"), b, 0o600)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	tn := fast
	tn.stop = 300 * time.Millisecond // предел остановки — то, что проверяется: глухой Host его пережидает
	k := s.startWith(tn)
	s.until("Host сборки 1 готов", partIs(k, "ready"))
	waitChan(t, "старый держатель снят", oldExited)
	gone(t, "прежний Host", old.Pid)
	now, _ := heldOf(s.home, "host")
	if now.Pid == old.Pid || !alive(now.Pid) || hostPart(k).Pid != now.Pid || s.n("host_start") != 1 {
		t.Fatalf("после перехода: запись %+v, состояние %+v, запусков Host %d", now, hostPart(k), s.n("host_start"))
	}
	if !alive(session.Pid) || !alive(session.Holder) {
		t.Fatal("держатель сессии не пережил переход Host")
	}
}
