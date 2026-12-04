package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Host получает группу ОС Keeper: SB_CGROUP в его окружении — папка группы процесса Keeper из /proc/self/cgroup.
func TestHostGetsKeeperGroup(t *testing.T) {
	b, _ := os.ReadFile("/proc/self/cgroup")
	rel, found := "", false
	for _, line := range strings.Split(string(b), "\n") {
		if r, ok := strings.CutPrefix(line, "0::"); ok {
			rel, found = r, true
		}
	}
	if !found {
		t.Skip("единой иерархии групп на этом компьютере нет")
	}
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("Host сборки 1 работает", running(k, 1))
	if got, want := hostEnv(s.home)["SB_CGROUP"], filepath.Join("/sys/fs/cgroup", rel); got != want {
		t.Fatalf("SB_CGROUP у Host %q, группа процесса Keeper %q", got, want)
	}
}

// Старт Keeper: пустая группа p/* убрана, непустая на месте со строкой журнала. Вход теста — папка вместо группы ОС: rmdir ведёт себя так же.
func TestStartSweepsEmptyGroups(t *testing.T) {
	s := newStand(t)
	group := t.TempDir()
	os.MkdirAll(filepath.Join(group, "p", "dead.1"), 0o755)
	os.MkdirAll(filepath.Join(group, "p", "live.2", "inner"), 0o755)
	os.MkdirAll(filepath.Join(group, "holders"), 0o755)
	tn := fast
	tn.group = group
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.startWith(tn)
	s.until("Host сборки 1 работает", running(k, 1))
	if fileExists(filepath.Join(group, "p", "dead.1")) || !fileExists(filepath.Join(group, "p", "live.2")) || !fileExists(filepath.Join(group, "holders")) {
		t.Fatal("после старта: пустая группа должна уйти, непустая и holders — остаться")
	}
	if s.n("group_kept", "group", "live.2") != 1 || s.n("group_kept") != 1 {
		t.Fatalf("строк group_kept %d, о live.2 — %d", s.n("group_kept"), s.n("group_kept", "group", "live.2"))
	}
	if got := hostEnv(s.home)["SB_CGROUP"]; got != group {
		t.Fatalf("SB_CGROUP у Host %q, группа Keeper %q", got, group)
	}
}
