package main

// Места программ машины (cgroup v2): группа ОС, под которой держатели ведут свои holders/ и p/<id>.<start>/ — группу каждой программы, — а
// Keeper рождает скрипты машины, p/scripts. У программ идёт счёт памяти, ядра делятся поровну: занятая сессия не отнимает процессор у Host и
// соседей. Раздать контроллеры может только группа, чей корень пуст, а главный процесс службы systemd рождает в корне её группы (с 258 —
// всегда, и потом переносит; корень со счётом процесс не принимает: «Failed to spawn executor: Device or resource busy»). Поэтому места — не в
// группе службы, а в своём юните рядом: его держит один sleep в подгруппе main, перезапускать его некому, и служба меняется как угодно
// (опыт 22 дек. 2026: systemd 259 — 13 подъёмов из 13, 255 — 9 из 9). Место Host и держателям называет SB_CGROUP.
import (
	"errors"
	"fmt"
	"os"
	"path/filepath"
	"strings"
)

// mainGroup — подгруппа того, кто держит группу мест: корень её остаётся пуст.
const mainGroup = "main"

// selfGroup — группа ОС этого процесса: строка «0::<путь>» файла /proc/self/cgroup под /sys/fs/cgroup. Единой иерархии нет — пусто.
func selfGroup() string {
	b, _ := os.ReadFile("/proc/self/cgroup")
	for _, line := range strings.Split(string(b), "\n") {
		if rel, ok := strings.CutPrefix(line, "0::"); ok {
			return filepath.Join("/sys/fs/cgroup", rel)
		}
	}
	return ""
}

// ownGroup — группа Keeper: своя, а у Keeper в подгруппе main (контейнер, коробка) — та, что над ней.
func ownGroup() string {
	dir := selfGroup()
	if filepath.Base(dir) == mainGroup {
		return filepath.Dir(dir)
	}
	return dir
}

// openPlaces — старт Keeper: пустые группы умерших держателей убраны, места программ открыты со счётом. Не вышло — строка group_bare с
// причиной: места — в группе Keeper, счёта нет, остальное работает.
func (k *Keeper) openPlaces() {
	if k.o.Group == "" {
		return
	}
	k.sweepGroups(k.o.Group)
	places, err := placesOf(k.o.Group)
	if err == nil && places != k.o.Group {
		k.sweepGroups(places)
	}
	if err == nil {
		err = countGroups(places)
	}
	if err != nil {
		k.note("group_bare", "why", err.Error())
		return
	}
	k.o.Group, k.sh.group = places, filepath.Join(places, "p", scriptsGroup)
}

// placesOf — группа мест: у службы ОС — юнит мест рядом с ней, нет его — заводится; у Keeper в подгруппе main — группа над ней. Прочему Keeper
// юнит не заводится: коробка, пущенная из сессии, оставила бы его после себя.
func placesOf(own string) (string, error) {
	if fleet, ok := strings.CutPrefix(filepath.Base(own), serviceName("")); ok {
		unit := placesUnit(strings.TrimSuffix(fleet, ".service"))
		places := filepath.Join(filepath.Dir(own), unit)
		if fileStat(places) == nil {
			// юнит без процесса systemd убирает вместе с группой — его держит sleep. Вид exec: systemd-run ждёт, пока sleep запущен, — он уже
			// в main; у вида simple он ещё в корне мест, и счёт получает «busy» (systemd 259: 109 раз из 200, у exec — ни разу)
			if _, err := command("systemd-run", "--user", "--quiet", "--collect", "--slice-inherit", "--unit="+unit, "--service-type=exec",
				"-p", "Delegate=yes", "-p", "DelegateSubgroup="+mainGroup, "-p", "KillMode=process", "sleep", "infinity"); err != nil {
				return "", err
			}
		}
		return places, nil
	}
	if selfGroup() != filepath.Join(own, mainGroup) {
		return "", errors.New("Keeper — не служба ОС и не в подгруппе main своей группы")
	}
	return own, nil
}

// scriptsGroup — группа скриптов машины среди групп программ: одна на все — в группе Keeper один скрипт весил бы столько же, сколько все сессии.
const scriptsGroup = "scripts"

// countGroups — счёт памяти и доля ядер у групп программ: контроллеры включаются в корне мест и в p. Сам корень создаёт не Keeper: его юнит.
func countGroups(places string) error {
	if fileStat(places) == nil {
		return fmt.Errorf("группы мест %s нет", places)
	}
	if err := os.MkdirAll(filepath.Join(places, "p", scriptsGroup), 0o755); err != nil {
		return err
	}
	for _, c := range []string{"+memory", "+cpu"} {
		for _, dir := range []string{places, filepath.Join(places, "p")} {
			if err := groupWrite(dir, "cgroup.subtree_control", c); err != nil {
				return fmt.Errorf("контроллер %s: %w", c, err)
			}
		}
	}
	return nil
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

// sweepGroups — пустые группы p/* убраны; непустая — её процессы живут — остаётся, строка журнала.
func (k *Keeper) sweepGroups(group string) {
	es, _ := os.ReadDir(filepath.Join(group, "p"))
	for _, e := range es {
		if !e.IsDir() {
			continue
		}
		if err := os.Remove(filepath.Join(group, "p", e.Name())); err != nil {
			k.note("group_kept", "group", e.Name(), "why", "группа не пуста — не тронута: "+err.Error())
		}
	}
}
