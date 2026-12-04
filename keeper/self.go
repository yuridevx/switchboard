package main

// Подмена себя — последним шагом плана прежних полей и первым — плана с частями: sha256 своего файла не тот, что у файла Keeper в плане →
// новый файл скачан потоком и сверен, своей
// командой check прочёл папку флота (настройки, план, записи о частях) и назвал номер сборки плана → свой файл подменён, keeper выходит,
// ОС поднимает новый; Host и сессии живут у держателей.
// Сбой — строка в журнале машины и в журнале флота; тот же план в следующий раз пробует снова.
import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"

	"switchboard/keeper/hold"
)

// selfUpdate — файл Keeper сборки build из плана; true — файл подменён, keeper выходит. Почему файл не встал, называет и ответ о состоянии.
// handover — шаг между проверкой нового файла и подменой: что новому Keeper оставить на диске; nil — ничего.
func (k *Keeper) selfUpdate(build int, f planFile, handover func() error) bool {
	k.locked(func() { k.selfWaits = false })
	if f.Sha256 == k.selfSha || f.Sha256 != "" && !f.linked() { // свой файл тот же; план с диска — без ссылки: подмену принесёт план флота
		k.locked(func() { k.selfWhy = "" })
		return false
	}
	failed := func(why string) bool {
		k.locked(func() { k.selfWhy = why })
		k.fault("keeper_failed", "build", build, "why", why)
		k.ledger("keeper.failed", fmt.Sprintf("Keeper %d — %s", build, why), map[string]any{"build": build})
		return false
	}
	if f.Sha256 == "" {
		return failed("download_failed: в плане нет sha256 файла Keeper")
	}
	dir := filepath.Join(k.home, "keeper-next")
	os.RemoveAll(dir)
	defer os.RemoveAll(dir)
	bin := filepath.Join(dir, exe("keeper"))
	os.MkdirAll(dir, 0o700)
	err := k.fetch(fmt.Sprintf("Keeper %d", build), f, bin)
	if k.ctx.Err() != nil {
		return false
	}
	if err == errNoLink { // это не сбой: файл принесёт план флота
		why := "файла Keeper плана нет, ссылку взять неоткуда — жду план флота"
		k.locked(func() { k.selfWhy, k.selfWaits = why, true })
		k.note("plan_waits", "build", build, "why", why)
		return false
	}
	if err != nil {
		return failed(err.Error())
	}
	ctx, cancel := context.WithTimeout(k.ctx, k.o.Stop)
	check := exec.CommandContext(ctx, bin, "check")
	check.Env = append(os.Environ(), "SB_HOME="+k.home)
	check.WaitDelay = waitDelay
	hold.Detached(check) // своя группа, без окна: у службы консоли нет
	out, err := check.Output()
	late := ctx.Err() == context.DeadlineExceeded
	cancel()
	if k.ctx.Err() != nil {
		return false // остановка прервала проверку: это не сбой подмены
	}
	if late {
		return failed(fmt.Sprintf("check_failed: новый файл не ответил за %v", k.o.Stop))
	}
	var r checked
	if got := strings.TrimSpace(string(out)); json.Unmarshal([]byte(got), &r) != nil || err != nil || !r.Ok || r.Build != build {
		return failed(fmt.Sprintf("check_failed: новый файл ответил «%s» (%v), а в плане сборка %d", got, err, build))
	}
	if handover != nil {
		// новый файл проверен и сейчас встанет: что ему оставить на диске, знает тот, кто зовёт
		if err := handover(); err != nil {
			return failed("передача: " + err.Error())
		}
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

// checked — ответ команды check: папка флота прочитана этой сборкой Keeper.
type checked struct {
	Ok    bool   `json:"ok"`
	Build int    `json:"build"`
	Why   string `json:"why,omitempty"`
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
