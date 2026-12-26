package main

import (
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"testing"
)

// Host получает группу ОС службы: SB_CGROUP в его окружении — папка группы процесса Keeper из /proc/self/cgroup, у Keeper в подгруппе main — над ней.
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
	if got, want := hostEnv(s.home)["SB_CGROUP"], filepath.Join("/sys/fs/cgroup", strings.TrimSuffix(rel, "/main")); got != want {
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
	os.MkdirAll(filepath.Join(group, "parts", "host.1"), 0o755)
	tn := fast
	tn.group = group
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.startWith(tn)
	s.until("Host сборки 1 работает", running(k, 1))
	if isFile(filepath.Join(group, "p", "dead.1")) || isFile(filepath.Join(group, "parts", "host.1")) || !isFile(filepath.Join(group, "p", "live.2")) || !isFile(filepath.Join(group, "holders")) {
		t.Fatal("после старта: пустая группа должна уйти, непустая и holders — остаться")
	}
	if s.n("group_kept", "group", "live.2") != 1 || s.n("group_kept") != 1 {
		t.Fatalf("строк group_kept %d, о live.2 — %d", s.n("group_kept"), s.n("group_kept", "group", "live.2"))
	}
	if s.n("group_bare") != 1 || !s.line("group_bare", "не в подгруппе main") {
		t.Fatalf("строк group_bare %d: %v", s.n("group_bare"), s.lines)
	}
	if got := hostEnv(s.home)["SB_CGROUP"]; got != group {
		t.Fatalf("SB_CGROUP у Host %q, группа Keeper %q", got, group)
	}
}

// Места со счётом: Host рождается вне p, под потолком которого идут сессии; у его группы считается память и есть доля ядер, скрипт машины
// рождается в общей группе скриптов, и когда её убрали (sbdev-1, 26 дек. 2026) — тоже. Потолок p — три четверти предела над местами. Keeper сменился в той же
// подгруппе main — Host и его процесс те же, строк group_bare нет. У службы ОС места — в своём юните: это проверяет живой шаг «служба
// сменилась при живой сессии» (tools/fleet/live-install.mjs).
// чьё: договор «Машины и места», раздел 3, эталон 13; потолок — факт: обрыв связи 23 дек. 2026 и опыт w1209.
func TestCountedGroupsSurviveNewKeeper(t *testing.T) {
	group := subGroup(t, "counted")
	s := newStand(t)
	for _, c := range []string{"+memory", "+cpu"} {
		// счёт раздают сверху вниз: группа стенда получает его от группы, в которой идут тесты, — её корень обязан быть пуст
		if err := errors.Join(groupWrite(keeperGroup(), "cgroup.subtree_control", c), groupWrite(filepath.Dir(group), "cgroup.subtree_control", c)); err != nil {
			if os.Getenv("CI") == "" {
				t.Skipf("контроллеры группе тестов не даны: %v — запуск из подгруппы main, как в ci.yml", err)
			}
			t.Fatal(err)
		}
	}
	main := filepath.Join(group, "main")
	os.Mkdir(main, 0o755)
	fd, err := os.Open(main)
	if err != nil {
		t.Fatal(err)
	}
	defer fd.Close()
	inMain := func(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{}; bornIn(cmd.SysProcAttr, fd) }
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.run(inMain)
	h, _ := heldOf(s.home, "host")
	of := func(pid int64) string {
		b, _ := os.ReadFile("/proc/" + strconv.FormatInt(pid, 10) + "/cgroup")
		_, rel, _ := strings.Cut(strings.TrimSpace(string(b)), "0::")
		return filepath.Join("/sys/fs/cgroup", rel)
	}
	scripts := filepath.Join(group, "p", "scripts")
	host := of(h.Pid)
	if filepath.Dir(host) != filepath.Join(group, "parts") {
		t.Fatalf("Host в группе %s", host)
	}
	over, err := memoryOver(group, groupRoot, "/proc/meminfo")
	if b, _ := os.ReadFile(filepath.Join(group, "p", "memory.max")); err != nil || strings.TrimSpace(string(b)) != strconv.FormatInt(over/4*3/4096*4096, 10) {
		t.Fatalf("потолок p %q при пределе над местами %d, %v", b, over, err)
	}
	for _, f := range []string{"memory.peak", "cpu.weight"} {
		if b, err := os.ReadFile(filepath.Join(host, f)); err != nil || strings.TrimSpace(string(b)) == "0" {
			t.Fatalf("%s у группы Host: %q, %v", f, b, err)
		}
	}
	for range 2 {
		r := ran(t, s.shellAsk("shell.run", person, map[string]any{"shell": "bash", "script": "cat /proc/self/cgroup", "wait": 600}))
		if _, rel, _ := strings.Cut(strings.TrimSpace(fmt.Sprint(r["out"])), "0::"); filepath.Join("/sys/fs/cgroup", rel) != scripts {
			t.Fatalf("скрипт машины в группе %v", r["out"])
		}
		if err := os.Remove(scripts); err != nil {
			t.Fatal(err)
		}
	}
	k.cmd.Process.Kill()
	<-k.exited
	s.run(inMain)
	if now, _ := heldOf(s.home, "host"); now.Pid != h.Pid || !alive(h.Pid) {
		t.Fatalf("после смены Keeper: Host был pid %d, стал %d", h.Pid, now.Pid)
	}
	if text := journalText(s.home); strings.Contains(text, `"group_bare"`) {
		t.Fatalf("в журнале есть group_bare: %s", text)
	}
}

// Предел над местами — наименьший по цепочке групп вверх вместе с корнем, чисел нет — память компьютера. Занято больше потолка — он не ставится:
// ядро сняло бы живые сессии. Кэш файлов не в счёт, его ядро сбросит; файлы в памяти (tmpfs) — в счёт, их сбросить некуда.
// чьё: факт — в контейнере предел стоит на корне его групп, а memory.max ниже занятого ядро исполняет снятием процессов; совет о выкладке 24 дек. 2026 — tmpfs.
func TestSessionsLimit(t *testing.T) {
	root := t.TempDir()
	places := filepath.Join(root, "slice", "places")
	put := func(rel, text string) {
		file := filepath.Join(root, rel)
		if err := errors.Join(os.MkdirAll(filepath.Dir(file), 0o755), os.WriteFile(file, []byte(text), 0o644)); err != nil {
			t.Fatal(err)
		}
	}
	put("meminfo", "MemTotal:       4096 kB\nMemFree: 1 kB\n")
	put("slice/places/memory.max", "max\n")
	for _, c := range []struct {
		name, root, slice string
		anon, shmem       int
		max               string
		of                int64
	}{
		{"чисел нет — память компьютера", "", "max", 1000, 0, "3145728", 4 << 20},
		{"предел среза", "", "2097152", 1000, 0, "1572864", 2 << 20},
		{"предел корня ниже", "1048576", "2097152", 1000, 1000, "786432", 1 << 20},
		{"занято больше потолка", "1048576", "2097152", 786432, 0, "max", 1 << 20},
		{"файлы в памяти больше потолка", "1048576", "2097152", 1000, 786432, "max", 1 << 20},
	} {
		os.Remove(filepath.Join(root, "memory.max"))
		if c.root != "" {
			put("memory.max", c.root+"\n")
		}
		put("slice/memory.max", c.slice+"\n")
		file := 1<<20 + c.shmem
		put("slice/places/p/memory.current", fmt.Sprintln(c.anon+file))
		put("slice/places/p/memory.stat", fmt.Sprintf("anon %d\nfile %d\nshmem %d\nfile_mapped 7\n", c.anon, file, c.shmem))
		put("slice/places/p/memory.max", "max")
		_, of, err := limitSessions(places, root, filepath.Join(root, "meminfo"))
		b, _ := os.ReadFile(filepath.Join(places, "p", "memory.max"))
		if of != c.of || !strings.HasPrefix(string(b), c.max) || (err != nil) != (c.max == "max") {
			t.Fatalf("%s: предел %d, потолок %q, %v", c.name, of, b, err)
		}
	}
}

// Служба ОС: места — в юните рядом с ней. Его группы нет — юнит заводится один раз, с одним sleep в подгруппе main; группа есть — берётся она.
// Не завёлся — причина словами systemd.
func TestServicePlacesUnit(t *testing.T) {
	slice, bin := t.TempDir(), t.TempDir()
	own, places, log := filepath.Join(slice, "switchboard2-keeper-home.service"), filepath.Join(slice, "switchboard2-places-home.service"), filepath.Join(bin, "log")
	run := func(tail string) {
		os.WriteFile(filepath.Join(bin, "systemd-run"), []byte("#!/bin/sh\necho \"$*\" >> "+log+"\n"+tail+"\n"), 0o755)
	}
	t.Setenv("PATH", bin+string(os.PathListSeparator)+os.Getenv("PATH"))
	run("echo 'Unknown assignment: DelegateSubgroup=main' >&2; exit 1")
	if _, err := placesOf(own); err == nil || !strings.Contains(err.Error(), "Unknown assignment") {
		t.Fatalf("юнит не завёлся: %v", err)
	}
	os.Remove(log)
	run("mkdir " + places)
	for range 2 {
		if got, err := placesOf(own); err != nil || got != places {
			t.Fatalf("места: %q, %v", got, err)
		}
	}
	b, _ := os.ReadFile(log)
	if want := "--user --quiet --collect --slice-inherit --unit=switchboard2-places-home.service --service-type=exec -p Delegate=yes -p DelegateSubgroup=main -p KillMode=process sleep infinity\n"; string(b) != want {
		t.Fatalf("заводили:\n%s\nждали:\n%s", b, want)
	}
}

// standGroup — группа ОС стенда: своя подгруппа под группой процесса теста; drop убирает её с пустыми подгруппами. Создать нельзя — пусто:
// держатели откажут словом no_group, тесты скажут это сами.
func standGroup() (string, func()) {
	dir := filepath.Join(keeperGroup(), "kt."+strconv.Itoa(os.Getpid()))
	if keeperGroup() == "" || os.Mkdir(dir, 0o755) != nil {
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
