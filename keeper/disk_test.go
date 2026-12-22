package main

import (
	"path/filepath"
	"strings"
	"testing"

	"switchboard/keeper/wire"
)

// Новый архив той же сборки не встал (здесь — скачанное не сошлось с отпечатком): прежняя папка сборки цела и Host прежний, рядом не осталось
// ни архива, ни черновика.
func TestBuildFolderSurvivesArchiveThatDidNotLand(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("Host сборки 1 работает", running(k, 1))
	h, _ := heldOf(s.home, "host")
	p := s.f.hostPlan(1, "ok", map[string]string{"more": "другой код"})
	s.f.spoil(p["parts"].([]any)[1].(map[string]any))
	s.f.setPlan(p)
	s.planned()
	s.until("отказ в журнале флота", func() bool { return s.f.ledgerHas("host.failed", "sha256") })
	if now, _ := heldOf(s.home, "host"); now.Pid != h.Pid || !isFile(filepath.Join(s.home, "host", "1", "src", "main.ts")) || !isFile(filepath.Join(s.home, "host", "1", "build.sha256")) {
		t.Fatalf("прежняя сборка тронута: pid %d → %d: %s", h.Pid, now.Pid, journalText(s.home))
	}
	if left, _ := filepath.Glob(filepath.Join(s.home, "host", "1?*")); len(left) != 0 {
		t.Fatalf("рядом со сборкой осталось: %v", left)
	}
}

// Запись о процессе Host другого протокола (Keeper новее уступил место этому): жив ли её процесс, не узнать — Host рядом не запускается,
// причина со словом «протокола» — в состоянии и в журнале флота, запись на месте.
func TestAlienProtocolRecordIsRefusedWithReason(t *testing.T) {
	s := newStand(t)
	file := fakeRecord(t, s.home, "host.json", wire.WireProcRecord{Id: "host", Owner: "keeper", Proto: wire.WireHoldProto + 1, Holder: int64(deadPid(t)), Pid: int64(deadPid(t)), Start: 1796300000000, Boot: bootMark(), Port: 1, Key: "6b6579"})
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("отказ в журнале флота", func() bool { return s.f.ledgerHas("host.failed", "протокола") })
	if p := hostPart(k); p.State != "failed" || !strings.Contains(p.Why, "не подтверждён") || s.n("host_start") != 0 || !isFile(file) {
		t.Fatalf("Host рядом с записью другого протокола: %+v, запусков %d", p, s.n("host_start"))
	}
}
