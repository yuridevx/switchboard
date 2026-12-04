package main

// Установка машины: keeper install --base <https://адрес флота> [--name <флот>]. Приглашение машины — первой строкой stdin, у
// службы Windows пароль пользователя — второй; секреты не в аргументах. Флот — из приглашения (флот:номер:секрет); redeem → machine.key;
// keeper.json — адрес флота и имя машины из ответа; файл keeper — в папке флота; служба ОС этого флота.
// Порядок: всё, что можно проверить, — до приёма приглашения: отказ словом, приглашение цело, на диске и в ОС ничего нового. Служба не
// встала после приёма — записанное этим запуском убирается.
// Снятие машины: keeper uninstall --name <флот> — служба, процессы флота и папка флота вместе с данными Host.
import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"

	"switchboard/keeper/files"
	"switchboard/keeper/hold"
	"switchboard/keeper/wire"
)

// redeemWait — ответ флота на приглашение: приглашение гасится до ответа, опоздавший ответ — потерянное приглашение.
const redeemWait = 30 * time.Second

type installFlags struct {
	base string
}

func parseInstall(args []string) (installFlags, error) {
	var f installFlags
	fs := flag.NewFlagSet("install", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	fs.StringVar(&f.base, "base", "", "")
	if err := fs.Parse(args); err != nil {
		return f, err
	}
	if fs.NArg() > 0 {
		return f, fmt.Errorf("незнакомый аргумент %q", fs.Arg(0))
	}
	if !strings.HasPrefix(f.base, "https://") && !strings.HasPrefix(f.base, "http://") {
		return f, errors.New("нужен адрес флота: --base https://…")
	}
	return f, nil
}

// service — служба ОС одного флота: всё, что установка и снятие делают в ОС. Настоящая — osService; тест подставляет свою.
type service interface {
	// Check — до любых изменений и до приёма приглашения: имя службы свободно, менеджер служб годится и доступен; in — ввод после
	// приглашения (Windows: пароль пользователя второй строкой).
	Check(in *bufio.Reader) error
	// Register — служба bin этого флота заведена и запущена; не вышло — в ОС от неё ничего не остаётся.
	Register(bin string) error
	// Remove — служба остановлена и убрана; службы нет — не ошибка: снятие доводит прерванное.
	Remove() error
}

// install — машина во флоте: флот из приглашения; проверка службы — до приёма приглашения; затем пропуск, keeper.json, файл keeper и
// служба ОС. fleet — из --name: с приглашением должен совпасть.
func install(args []string, fleet string, in *bufio.Reader, newService func(fleet string) service) error {
	f, err := parseInstall(args)
	if err != nil {
		return err
	}
	invite, fleet, err := readInvite(in, fleet)
	if err != nil {
		return err
	}
	home, err := homeDir(fleet)
	if err != nil {
		return err
	}
	c, err := readConf(home)
	if err != nil {
		return fmt.Errorf("keeper.json не прочитан: %w", err)
	}
	svc := newService(fleet)
	if err := svc.Check(in); err != nil {
		return err
	}
	c.Base = strings.TrimSuffix(f.base, "/")
	key, machine, err := redeem(c.Base, invite, fleet)
	if err != nil {
		return err
	}
	c.Machine = machine
	// приглашение погашено: дальше любой отказ убирает записанное этим запуском
	wrote := []string{filepath.Join(home, "machine.key"), filepath.Join(home, "keeper.json")}
	undo := func(err error) error {
		for _, p := range wrote {
			os.Remove(p)
		}
		os.Remove(home) // пустая папка флота; с чужим содержимым остаётся
		return fmt.Errorf("%w — приглашение погашено, записанное установкой убрано: нужно новое приглашение", err)
	}
	if err := files.Write(wrote[0], []byte(key+"\n")); err != nil {
		return undo(err)
	}
	if err := c.write(home); err != nil {
		return undo(err)
	}
	bin, placed, err := placeSelf(home)
	if placed {
		wrote = append(wrote, bin)
	}
	if err != nil {
		return undo(err)
	}
	if err := svc.Register(bin); err != nil {
		return undo(fmt.Errorf("служба %s не зарегистрирована: %w", serviceName(fleet), err))
	}
	return nil
}

// readInvite — приглашение первой строкой stdin; его флот — флот этой службы (с --name — должен совпасть).
func readInvite(in *bufio.Reader, named string) (invite, fleet string, err error) {
	invite, err = readLine(in)
	if err != nil || invite == "" {
		return "", "", fmt.Errorf("приглашение машины — первой строкой stdin: нет строки в stdin: %v", err)
	}
	fleet = passFleet(invite)
	if fleet == "" {
		return "", "", errors.New("приглашение не вида флот:номер:секрет")
	}
	if named != "" && named != fleet {
		return "", "", fmt.Errorf("приглашение флота %s, а --name %s", fleet, named)
	}
	return invite, fleet, nil
}

// redeem — приглашение принято флотом: пропуск машины и её имя. На диск ничего не пишет.
func redeem(base, invite, fleet string) (key, machine string, err error) {
	var r reply
	ctx, cancel := context.WithTimeout(context.Background(), redeemWait)
	defer cancel()
	if err := postCall(ctx, base, "", map[string]any{"type": "redeem", "id": "r" + newID(), "trace": "t" + newID(), "invite": invite}, &r); err != nil {
		return "", "", fmt.Errorf("приглашение не принято: %w", err)
	}
	if !r.OK {
		return "", "", fmt.Errorf("приглашение не принято: %s %s", r.Error, r.Why)
	}
	var res struct{ Key, Addr string }
	if err := json.Unmarshal(r.Result, &res); err != nil {
		return "", "", fmt.Errorf("приглашение не принято: ответ не разобран: %w", err)
	}
	machine, ok := strings.CutPrefix(res.Addr, "@")
	if !ok || !files.Name(machine) || strings.Contains(machine, "~") {
		return "", "", fmt.Errorf("приглашение не машины: пропуск выдан адресу %s", res.Addr)
	}
	if passFleet(res.Key) != fleet {
		return "", "", fmt.Errorf("пропуск не флота %s", fleet)
	}
	return res.Key, machine, nil
}

// readLine — строка stdin без перевода строки.
func readLine(in *bufio.Reader) (string, error) {
	l, err := in.ReadString('\n')
	if err == io.EOF && l != "" {
		err = nil
	}
	return strings.TrimRight(l, "\r\n"), err
}

// placeSelf — файл keeper в папке флота: его запускает служба и его подменяет keeper. placed — файл положен этим запуском.
func placeSelf(home string) (dst string, placed bool, err error) {
	me, err := os.Executable()
	if err != nil {
		return "", false, err
	}
	dst = filepath.Join(home, exe("keeper"))
	if a, b := fileStat(me), fileStat(dst); a != nil && b != nil && os.SameFile(a, b) {
		return dst, false, nil
	}
	os.MkdirAll(home, 0o700)
	err = replace(dst, me)
	return dst, err == nil, err
}

func fileStat(p string) os.FileInfo { s, _ := os.Stat(p); return s }

// heldWait — срок на один держатель при снятии: подключение, выход его процесса после «убей», выход самого держателя.
var heldWait = time.Minute

// uninstall — машина снята целиком: служба остановлена и убрана → процессы флота остановлены → папка флота удалена вместе с данными Host.
// Отказ на шаге — словом, дальше не идёт; повтор команды доводит до конца.
func uninstall(fleet string, svc service, out io.Writer) error {
	home, err := homeDir(fleet)
	if err != nil {
		return err
	}
	if fileStat(home) == nil {
		// папки нет: остаться могла только служба
		if err := svc.Remove(); err != nil {
			return err
		}
		fmt.Fprintf(out, "папки флота %s нет: служба %s убрана, если была\n", home, serviceName(fleet))
		return nil
	}
	if err := svc.Remove(); err != nil {
		return err
	}
	n, err := stopHeld(home)
	if err != nil {
		return fmt.Errorf("служба убрана, папка флота %s не тронута: %w", home, err)
	}
	left, err := removeHome(home, fleet)
	if err != nil {
		return fmt.Errorf("служба убрана, процессов флота остановлено %d, папка флота %s удалена не вся: %w", n, home, err)
	}
	fmt.Fprintf(out, "машина флота %s снята: служба %s убрана, процессов флота остановлено %d, папка %s удалена целиком — с данными Host: разговоры и настройки сессий этой машины не вернуть\n",
		fleet, serviceName(fleet), n, home)
	if left != "" {
		fmt.Fprintf(out, "работающий файл keeper перенесён в %s — ОС удалит его при перезагрузке\n", left)
	}
	return nil
}

// stopHeld — процессы флота на машине остановлены: по записям procs каждый держатель получает «убей» — он снимает группу ОС своего
// процесса целиком — и выходит сам. Сначала части Keeper: живой Host поднял бы сессии заново. Возврат — сколько остановлено. Живая запись
// осталась или запись не по договору — отказ словом.
func stopHeld(home string) (int, error) {
	dir := filepath.Join(home, "procs")
	n := 0
	for _, own := range []bool{true, false} {
		hold.Sweep(dir)
		rs, err := heldRecords(dir)
		if err != nil {
			return n, err
		}
		for _, r := range rs {
			if own && r.Owner != "keeper" {
				continue
			}
			if err := killHeld(r); err != nil {
				return n, fmt.Errorf("процесс id %s (pid %d, держатель %d) жив: %w — останови его руками и повтори", r.Id, r.Pid, r.Holder, err)
			}
			n++
		}
	}
	hold.Sweep(dir)
	rs, err := heldRecords(dir)
	if err == nil && len(rs) > 0 {
		err = fmt.Errorf("после остановки живы процессы флота: %d, первый — id %s (pid %d, держатель %d): его подняли заново — повтори", len(rs), rs[0].Id, rs[0].Pid, rs[0].Holder)
	}
	return n, err
}

// heldRecords — записи procs о живых процессах. Запись прежнего протокола уборка не трогает: её держатель говорит по-другому, замка у неё
// нет — жив ли её процесс, говорит ОС. Мёртвая (прежняя загрузка или ни процесса, ни держателя) снятию не мешает; живая — отказ, который
// называет запись и номера процессов: их останавливают руками.
func heldRecords(dir string) ([]wire.WireProcRecord, error) {
	names, _ := filepath.Glob(filepath.Join(dir, "*.json"))
	var rs []wire.WireProcRecord
	for _, name := range names {
		var r wire.WireProcRecord
		b, err := os.ReadFile(name)
		if os.IsNotExist(err) {
			continue // запись убрал её держатель
		}
		if err != nil || json.Unmarshal(b, &r) != nil {
			return nil, fmt.Errorf("запись о процессе %s не читается (%v): чей процесс за ней, не узнать — проверь и убери её руками, затем повтори", filepath.Base(name), err)
		}
		if r.Proto == wire.WireHoldProto {
			rs = append(rs, r)
			continue
		}
		if r.Boot == hold.Boot() && (hold.Alive(int(r.Pid)) || hold.Alive(int(r.Holder))) {
			return nil, fmt.Errorf("запись %s прежнего протокола держателя (%d), её процесс жив: id %s, pid %d, держатель %d — останови их руками и повтори",
				filepath.Base(name), r.Proto, r.Id, r.Pid, r.Holder)
		}
	}
	return rs, nil
}

// killHeld — один держатель: хозяином по ключу записи, «убей», кадр выхода подтверждён, держатель вышел.
func killHeld(r wire.WireProcRecord) error {
	h, err := attach(r)
	if err != nil {
		return err
	}
	h.kill()
	h.watch(h.greet.Acked, func([]byte) {}, func(int64) error { return nil }, func(*held) {})
	select {
	case <-h.done:
	case <-time.After(heldWait):
		h.c.Close()
		return fmt.Errorf("не вышел за %v после «убей»", heldWait)
	}
	if h.exit == nil {
		return errors.New(h.lost)
	}
	if !hold.WaitGone(int(r.Holder), heldWait) {
		return fmt.Errorf("держатель не вышел за %v", heldWait)
	}
	return nil
}
