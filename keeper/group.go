package main

// Группа ОС службы (Linux, cgroup v2). Раскладку под ней ведёт держатель: holders/ и p/<id>.<start>/ — группа программы; сам Keeper живёт в
// main/, скрипты машины — в p/scripts/. Keeper называет Host и держателям папку группы службы в SB_CGROUP, при старте убирает пустые группы p/*
// умерших держателей и включает у остальных счёт памяти и ядра поровну: занятая сессия не отнимает процессор у Host и соседей.
import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// mainGroup — подгруппа Keeper. Рождает его в ней systemd (строка DelegateSubgroup= юнита): сам Keeper переноситься туда не должен. В группу с
// включёнными контроллерами ядро процесс не пускает, и новый Keeper, которого systemd поставил бы в корень службы, не поднялся бы никогда
// (219/CGROUP; опыт 22 дек. 2026, systemd 255: без строки 7 отказов из 7, с ней — подъёмы все).
const mainGroup = "main"

// selfGroup — группа ОС этого процесса: строка «0::<путь>» файла /proc/self/cgroup под /sys/fs/cgroup. Единой иерархии нет (Windows, macOS,
// старое ядро) — пусто.
func selfGroup() string {
	b, _ := os.ReadFile("/proc/self/cgroup")
	for _, line := range strings.Split(string(b), "\n") {
		if rel, ok := strings.CutPrefix(line, "0::"); ok {
			return filepath.Join("/sys/fs/cgroup", rel)
		}
	}
	return ""
}

// ownGroup — группа службы: своя, а у Keeper в подгруппе main — та, что над ней.
func ownGroup() string {
	dir := selfGroup()
	if filepath.Base(dir) == mainGroup {
		return filepath.Dir(dir)
	}
	return dir
}

// countGroups — счёт памяти и ядра поровну у групп p/*. Не вышло — строка group_bare с причиной, и всё работает без них.
func (k *Keeper) countGroups() {
	if k.o.Group == "" {
		return
	}
	scripts, err := splitGroup(k.o.Group)
	if err != nil {
		k.note("group_bare", "why", err.Error())
		return
	}
	k.sh.group = scripts
}

// splitGroup — освободить корень группы службы и включить контроллеры в нём и в p: группа, чьи процессы живут в ней самой, раздать их не может.
// Процессы корня — брошенные скрипты прежнего Keeper — уходят в группу скриптов; возврат — она.
func splitGroup(base string) (scripts string, err error) {
	if self := selfGroup(); self != filepath.Join(base, mainGroup) {
		return "", errors.New("Keeper не в подгруппе main: в юните службы нет строки DelegateSubgroup=main")
	}
	scripts = filepath.Join(base, "p", "scripts")
	if err := os.MkdirAll(scripts, 0o755); err != nil {
		return "", err
	}
	// процесс корня мог родить потомка, пока шёл перенос: круг повторяется, пока он кого-то переносит
	for moved := true; moved; {
		moved = false
		b, err := os.ReadFile(filepath.Join(base, "cgroup.procs"))
		if err != nil {
			return "", err
		}
		for _, pid := range strings.Fields(string(b)) {
			moved = groupWrite(scripts, "cgroup.procs", pid) == nil || moved
		}
	}
	for _, c := range []string{"+memory", "+cpu"} {
		for _, dir := range []string{base, filepath.Join(base, "p")} {
			if err := groupWrite(dir, "cgroup.subtree_control", c); err != nil {
				return "", fmt.Errorf("контроллер %s: %w", c, err)
			}
		}
	}
	return scripts, nil
}

// groupWrite — слово в файл группы ОС.
func groupWrite(dir, file, text string) error {
	f, err := os.OpenFile(filepath.Join(dir, file), os.O_WRONLY, 0)
	if err != nil {
		return err
	}
	defer f.Close()
	_, err = f.WriteString(text)
	return err
}

// sweepGroups — старт Keeper: пустые группы p/* убраны; непустая — её процессы живут — остаётся, строка журнала.
func (k *Keeper) sweepGroups() {
	if k.o.Group == "" {
		return
	}
	es, _ := os.ReadDir(filepath.Join(k.o.Group, "p"))
	for _, e := range es {
		if !e.IsDir() {
			continue
		}
		if err := os.Remove(filepath.Join(k.o.Group, "p", e.Name())); err != nil {
			k.note("group_kept", "group", e.Name(), "why", "группа не пуста — не тронута: "+err.Error())
		}
	}
}
