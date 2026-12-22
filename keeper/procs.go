package main

// Записи о процессах папки флота — procs: их пишут держатели, Keeper только читает и убирает мёртвые. Чтение одно: им пользуются принятие
// держателей на старте, чистка папок и снятие машины.
import (
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"slices"
	"strings"

	"switchboard/keeper/hold"
	"switchboard/keeper/wire"
)

func procsDir(home string) string { return filepath.Join(home, "procs") }

// procs — записи нынешней загрузки ОС; у прежней процессов нет, и её записи пропускаются.
type procs struct {
	live     []wire.WireProcRecord // замок записи занят: держатель жив
	dead     []wire.WireProcRecord // замок свободен: держателя нет, а запись осталась
	starting string                // занятый замок без записи: держатель стартует — он берёт замок до записи о себе; пусто — таких нет
}

// readProcs — записи папки. Запись, которая не читается, остальных не закрывает: ошибка — о первой такой, чей процесс за ней, не узнать.
func readProcs(home string) (rs procs, bad error) {
	dir := procsDir(home)
	es, err := os.ReadDir(dir)
	if err != nil && !os.IsNotExist(err) {
		return rs, fmt.Errorf("папка записей о процессах не прочитана: %w", err)
	}
	locks := map[string]bool{}
	for _, e := range es {
		if !strings.HasSuffix(e.Name(), ".json") {
			continue
		}
		var r wire.WireProcRecord
		b, err := os.ReadFile(filepath.Join(dir, e.Name()))
		if os.IsNotExist(err) {
			continue // запись убрал её держатель
		}
		if err == nil {
			err = json.Unmarshal(b, &r)
		}
		lock := wire.WireProcFileLock(r)
		locks[lock] = true
		switch {
		case err != nil:
			if bad == nil {
				bad = fmt.Errorf("запись о процессе %s не читается (%v): чей процесс за ней, не узнать", e.Name(), err)
			}
		case r.Boot != hold.Boot():
		case hold.Busy(filepath.Join(dir, lock)):
			rs.live = append(rs.live, r)
		default:
			rs.dead = append(rs.dead, r)
		}
	}
	if i := slices.IndexFunc(es, func(e os.DirEntry) bool {
		return strings.HasSuffix(e.Name(), ".lock") && !locks[e.Name()] && hold.Busy(filepath.Join(dir, e.Name()))
	}); i >= 0 {
		rs.starting = es[i].Name()
	}
	return rs, bad
}

// recordFile — файл записи о держателе части; имя — из договора.
func (k *Keeper) recordFile(name string) string {
	return filepath.Join(procsDir(k.home), wire.WireProcFileRecord(wire.WireProcRecord{Id: name}))
}

// record — запись о держателе части; false — её нет или она не о держателе Keeper.
func (k *Keeper) record(name string) (wire.WireProcRecord, bool) {
	var r wire.WireProcRecord
	b, err := os.ReadFile(k.recordFile(name))
	return r, err == nil && json.Unmarshal(b, &r) == nil && r.Owner == "keeper" && r.Id == name
}

// sweep — уборка записей перед тем, как их читают: записи по договору, чьи держатели мертвы (убиты без уборки, прежняя загрузка).
func (k *Keeper) sweep() {
	for _, r := range hold.Sweep(procsDir(k.home)) {
		k.note("proc_swept", "id", r.Id, "holder", r.Holder, "pid", r.Pid, "why", "держателя записи нет: замок записи свободен или запись прежней загрузки — запись убрана")
	}
}
