package main

// Подмена себя — первым шагом плана: sha256 своего файла не тот, что у файла Keeper в плане → новый файл скачан потоком и сверен, своей
// командой check прочёл папку флота (настройки, план, записи о частях) и назвал номер сборки плана → свой файл подменён, keeper выходит,
// ОС поднимает новый; Host и сессии живут у держателей.
// Сбой — строка в журнале машины и в журнале флота; тот же план в следующий раз пробует снова.
import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"strings"
)

// selfUpdate — файл Keeper сборки build из плана; true — файл подменён, keeper выходит. Почему файл не встал, называет и ответ о состоянии.
func (k *Keeper) selfUpdate(build int, sha string) bool {
	k.locked(func() { k.selfWaits, k.selfShut = false, false })
	if sha == k.selfSha {
		k.locked(func() { k.selfWhy = "" })
		return false
	}
	failed := func(why string) bool {
		k.locked(func() { k.selfWhy = why })
		k.fault("keeper_failed", "build", build, "why", why)
		k.ledger("keeper.failed", fmt.Sprintf("Keeper %d — %s", build, why), map[string]any{"build": build})
		return false
	}
	if sha == "" {
		return failed("download_failed: в плане нет sha256 файла Keeper")
	}
	dir := filepath.Join(k.home, "keeper-next")
	os.RemoveAll(dir)
	defer os.RemoveAll(dir)
	bin := filepath.Join(dir, exe("keeper"))
	os.MkdirAll(dir, 0o700)
	err := k.fetch(fmt.Sprintf("Keeper %d", build), sha, bin)
	if k.ctx.Err() != nil {
		return false
	}
	if errors.Is(err, errNoFile) { // это не сбой: файл принесёт план флота, взятый снова
		k.locked(func() { k.selfWhy, k.selfWaits = err.Error(), true })
		k.note("plan_waits", "build", build, "why", err.Error())
		return false
	}
	if err != nil {
		return failed(err.Error())
	}
	r, err := k.ask(fmt.Sprintf("новый файл Keeper %d", build), k.o.Stop, "", append(os.Environ(), "SB_HOME="+k.home), bin, "check")
	if k.ctx.Err() != nil {
		return false // остановка прервала проверку: это не сбой подмены
	}
	if err == nil && r.Build != build {
		err = fmt.Errorf("check_failed: новый файл Keeper назвал сборку %d, а в плане %d", r.Build, build)
	}
	if err != nil {
		return failed(err.Error())
	}
	// отказ входа службы ОС не повторяет: выйти сейчас — оставить машину без Keeper
	if why := osShut(); why != "" {
		k.locked(func() { k.selfShut = true })
		return failed("подмена отложена: " + why)
	}
	target, err := k.o.Self()
	if err == nil {
		err = replace(target, bin)
	}
	if err != nil {
		return failed("подмена: " + err.Error())
	}
	k.note("self_update", "from", buildNumber(), "to", build, "why", "файл подменён — выход, ОС поднимет новый")
	k.ledger("keeper.updated", fmt.Sprintf("Keeper %d → %d", buildNumber(), build), map[string]any{"from": buildNumber(), "to": build})
	return true
}

// checkHome — команда check: файл Keeper читает папку флота своими формами — keeper.json, plan.json, parts.json. Файла нет — это не отказ:
// Keeper стартует и без него.
func checkHome(home string) checked {
	bad := func(name string, err error) checked {
		return checked{Build: buildNumber(), Why: name + " не прочитан: " + err.Error()}
	}
	if _, err := readConf(home); err != nil {
		return bad("keeper.json", err)
	}
	for name, v := range map[string]any{"plan.json": &plan{}, "parts.json": &map[string]partState{}} {
		b, err := os.ReadFile(filepath.Join(home, name))
		if err == nil {
			err = json.Unmarshal(b, v)
		}
		if err != nil && !os.IsNotExist(err) {
			return bad(name, err)
		}
	}
	return checked{Ok: true, Build: buildNumber()}
}

// secondName — второе имя файла Keeper: <папка флота>/bin/sb, команда сейфа. Отстало от своего файла — старт ставит его заново.
func (k *Keeper) secondName(me string) error {
	dst := filepath.Join(k.binDir(), exe("sb"))
	clearOld(dst)
	if sum, _ := fileSha(dst); sum == k.selfSha {
		return nil
	}
	if err := os.MkdirAll(k.binDir(), 0o755); err != nil {
		return err
	}
	return replace(dst, me)
}

func (k *Keeper) binDir() string { return filepath.Join(k.home, "bin") }

// environ — окружение всего, что Keeper запускает: команда sb — на пути. Строка пути одна: Windows зовёт её Path, и из двух взял бы прежнюю.
func (k *Keeper) environ() []string {
	path := func(kv string) bool { return strings.HasPrefix(strings.ToUpper(kv), "PATH=") }
	return append(slices.DeleteFunc(os.Environ(), path), "PATH="+k.binDir()+string(os.PathListSeparator)+os.Getenv("PATH"))
}

// clearOld — убрать прежние файлы, отставленные подменой dst: занятый остаётся до следующего старта.
func clearOld(dst string) {
	olds, _ := filepath.Glob(dst + ".*.old")
	for _, f := range olds {
		os.Remove(f)
	}
}

// replace — dst становится копией src: копия рядом, прежний файл — в <dst>.<сборка>.<pid>.old (занятое и работающее имя не мешает),
// копия на место. Не вышло — dst прежний. Прежние файлы убирает старт keeper.
func replace(dst, src string) error {
	next := dst + ".new"
	if err := copyFile(next, src); err != nil {
		return err
	}
	old := fmt.Sprintf("%s.%s.%d.old", dst, build, os.Getpid())
	if err := os.Rename(dst, old); err != nil && !os.IsNotExist(err) {
		os.Remove(next)
		return err
	}
	if err := os.Rename(next, dst); err != nil {
		os.Rename(old, dst)
		return err
	}
	return nil
}

func copyFile(dst, src string) error {
	in, err := os.Open(src)
	if err != nil {
		return err
	}
	defer in.Close()
	out, err := os.OpenFile(dst, os.O_CREATE|os.O_TRUNC|os.O_WRONLY, 0o755)
	if err != nil {
		return err
	}
	if _, err = io.Copy(out, in); err != nil {
		out.Close()
		return err
	}
	return out.Close()
}

func exe(name string) string {
	if runtime.GOOS == "windows" {
		return name + ".exe"
	}
	return name
}
