package main

import (
	"os"
	"path/filepath"
	"strconv"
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
	tn := fast
	tn.group = "" // не названа — своя
	k := s.startWith(tn)
	s.until("Host сборки 1 работает", running(k, 1))
	if got, want := hostEnv(s.home)["SB_CGROUP"], filepath.Join("/sys/fs/cgroup", rel); got != want {
		t.Fatalf("SB_CGROUP у Host %q, группа процесса Keeper %q", got, want)
	}
}

// Старт Keeper: пустая группа p/* убрана, непустая на месте со строкой журнала. Непустая здесь — группа с подгруппой: rmdir ведёт себя так же,
// как с живыми процессами.
func TestStartSweepsEmptyGroups(t *testing.T) {
	s := newStand(t)
	group := subGroup(t, "sweep")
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

// standGroup — группа ОС стенда: своя подгруппа под группой процесса теста; drop убирает её с пустыми подгруппами. Создать нельзя — пусто:
// держатели откажут словом no_group, тесты скажут это сами.
func standGroup() (string, func()) {
	dir := filepath.Join(ownGroup(), "kt."+strconv.Itoa(os.Getpid()))
	if ownGroup() == "" || os.Mkdir(dir, 0o755) != nil {
		return "", func() {}
	}
	return dir, func() { dropGroups(dir) }
}

// dropGroups — убрать группу со всеми подгруппами, снизу вверх; непустая остаётся.
func dropGroups(dir string) {
	es, _ := os.ReadDir(dir)
	for _, e := range es {
		if e.IsDir() {
			dropGroups(filepath.Join(dir, e.Name()))
		}
	}
	os.Remove(dir)
}

// subGroup — своя группа ОС теста под группой стенда: в ней никто, кроме него, групп не ведёт.
func subGroup(t *testing.T, name string) string {
	t.Helper()
	dir := filepath.Join(os.Getenv("SB_CGROUP"), name)
	if err := os.Mkdir(dir, 0o755); err != nil {
		t.Fatalf("группа ОС теста: %v", err)
	}
	t.Cleanup(func() { dropGroups(dir) })
	return dir
}
