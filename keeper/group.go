package main

// Группа ОС Keeper (Linux, cgroup v2): Keeper живёт в корне группы службы, раскладку под ней — holders/ и p/<id>.<start>/ — ведёт держатель.
// Keeper называет Host и держателям папку своей группы в SB_CGROUP и при старте убирает пустые группы p/* умерших держателей. Контроллеры
// в поддереве не включает: с ними ядро не даст процессу жить в самой группе рядом с дочерними.
import (
	"os"
	"path/filepath"
	"strings"
)

// ownGroup — папка группы ОС этого процесса: строка «0::<путь>» файла /proc/self/cgroup под /sys/fs/cgroup. Единой иерархии нет
// (Windows, старое ядро) — пусто: переменной нет.
func ownGroup() string {
	b, _ := os.ReadFile("/proc/self/cgroup")
	for _, line := range strings.Split(string(b), "\n") {
		if rel, ok := strings.CutPrefix(line, "0::"); ok {
			return filepath.Join("/sys/fs/cgroup", rel)
		}
	}
	return ""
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
