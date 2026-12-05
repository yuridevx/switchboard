package main

// Установка машины: keeper install --base <https://адрес флота> [--name <флот>]. Приглашение машины — первой строкой stdin, у
// службы Windows пароль пользователя — второй; секреты не в аргументах. Флот — из приглашения (флот:номер:секрет); redeem → machine.key;
// keeper.json — адрес флота и имя машины из ответа; файл keeper — в папке флота; служба ОС этого флота.
// Порядок: всё, что можно проверить, — до приёма приглашения: отказ словом, приглашение цело, на диске и в ОС ничего нового. Служба не
// встала после приёма — записанное этим запуском убирается.
// Снятие машины: keeper uninstall --name <флот> — служба, процессы флота, уход из списка флота и папка флота вместе с данными Host.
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

// leaveWait — ответ флота на уход машины при снятии.
const leaveWait = 30 * time.Second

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
	if err := ownHome(home, fleet); err != nil {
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
	var wrote []string
	undo := func(err error) error {
		for _, p := range wrote {
			os.Remove(p)
		}
		os.Remove(home) // пустая папка флота; с чужим содержимым остаётся
		return fmt.Errorf("%w — приглашение погашено, записанное установкой убрано: нужно новое приглашение", err)
	}
	if err := files.Write(filepath.Join(home, "machine.key"), []byte(key+"\n")); err != nil {
		return undo(err)
	}
	wrote = append(wrote, filepath.Join(home, "machine.key"))
	if err := c.write(home); err != nil {
		return undo(err)
	}
	wrote = append(wrote, filepath.Join(home, "keeper.json"))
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

// ownHome — папка home — этого флота: пропуск в ней, если есть, того же флота. Папку называет и SB_HOME — у сессии флота он стоит
// всегда и указывает на её флот: команда про другой флот чужую папку не берёт.
func ownHome(home, fleet string) error {
	b, err := os.ReadFile(filepath.Join(home, "machine.key"))
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return fmt.Errorf("пропуск папки %s не прочитан — чья она, не узнать: %w", home, err)
	}
	if has := passFleet(strings.TrimSpace(string(b))); has != fleet {
		return fmt.Errorf("папка %s — не флота %s: пропуск в ней флота %q; папку флота называет SB_HOME — убери его из окружения команды", home, fleet, has)
	}
	return nil
}

// uninstall — машина снята целиком: служба остановлена и убрана → процессы флота остановлены → машина ушла из списка флота → папка флота
// удалена вместе с данными Host. Отказ на шаге — словом, дальше не идёт; повтор команды доводит до конца. Уход из списка снятие не держит:
// флот недоступен или отказал — снятие идёт дальше, вывод называет машину, которая осталась в списке, и чем её убрать.
func uninstall(fleet string, svc service, out io.Writer) error {
	home, err := homeDir(fleet)
	if err != nil {
		return err
	}
	if err := ownHome(home, fleet); err != nil {
		return err
	}
	if err := svc.Remove(); err != nil {
		return err
	}
	if fileStat(home) == nil {
		fmt.Fprintf(out, "папки флота %s нет: служба %s убрана, если была\n", home, serviceName(fleet))
		return nil
	}
	n, err := stopHeld(home)
	if err != nil {
		return fmt.Errorf("служба убрана, папка флота %s не тронута: %w", home, err)
	}
	gone := leave(home)
	left, err := removeHome(home, fleet)
	if err != nil {
		return fmt.Errorf("служба убрана, процессов флота остановлено %d, %s; папка флота %s удалена не вся: %w", n, gone, home, err)
	}
	fmt.Fprintf(out, "машина флота %s снята: служба %s убрана, процессов флота остановлено %d, папка %s удалена целиком — с данными Host: разговоры и настройки сессий этой машины не вернуть\n",
		fleet, serviceName(fleet), n, home)
	fmt.Fprintln(out, gone)
	if left != "" {
		fmt.Fprintf(out, "работающий файл keeper перенесён в %s — ОС удалит его при перезагрузке\n", left)
	}
	return nil
}

// leave — флот узнал об уходе машины: её пропуск отзывает сам себя — тем же запросом revoke, которым пропуск отзывает человек; флот
// убирает машину из списка и освобождает её имя. Пропуск идёт только заголовком запроса; в запросе и в ответе снятия — его номер.
// Возврат — строка вывода: машина ушла или осталась в списке — с причиной как есть и тем, чем её убрать. Повторов нет.
func leave(home string) string {
	key, _ := machineKey(home)
	c, _ := readConf(home)
	p := strings.Split(key, ":")
	if len(p) != 3 || c.Base == "" {
		return fmt.Sprintf("пропуска машины или адреса флота в папке %s нет — флоту об уходе машины %s не сообщено: если она осталась в списке флота, её убирает отзыв её пропуска (revoke)", home, c.Machine)
	}
	kid := p[1]
	var r reply
	ctx, cancel := context.WithTimeout(context.Background(), leaveWait)
	defer cancel()
	err := postCall(ctx, c.Base, key, map[string]any{"type": "revoke", "id": "r" + newID(), "trace": "t" + newID(), "kid": kid}, &r)
	switch {
	case err == nil && r.OK:
		return fmt.Sprintf("машина %s ушла из списка флота: пропуск %s отозван", c.Machine, kid)
	case err == nil && r.Error == "bad_key":
		return fmt.Sprintf("пропуск %s машины %s уже отозван: в списке флота её нет", kid, c.Machine)
	case err == nil:
		err = fmt.Errorf("%s %s", r.Error, r.Why)
	}
	return fmt.Sprintf("машина %s осталась в списке флота — флот об её уходе не узнал: %v; убрать её — отозвать пропуск: revoke {kid: %q}", c.Machine, err, kid)
}

// stopHeld — процессы флота на машине остановлены: каждый живой держатель получает «убей» — он снимает группу ОС своего процесса целиком —
// и выходит сам. Сначала части Keeper: живой Host поднял бы сессии заново. Возврат — сколько остановлено. Процесс, до которого по договору
// не дотянуться, жив — отказ словом; после остановки кто-то жив или стартует — тоже.
func stopHeld(home string) (int, error) {
	dir := filepath.Join(home, "procs")
	n := 0
	for _, own := range []bool{true, false} {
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
	rs, err := heldRecords(dir)
	if err != nil {
		return n, err
	}
	if len(rs) > 0 {
		return n, fmt.Errorf("после остановки живы процессы флота: %d, первый — id %s (pid %d, держатель %d): его подняли заново — повтори", len(rs), rs[0].Id, rs[0].Pid, rs[0].Holder)
	}
	es, err := os.ReadDir(dir)
	if err != nil && !os.IsNotExist(err) {
		return n, fmt.Errorf("папка записей о процессах не прочитана: %w", err)
	}
	for _, e := range es {
		if strings.HasSuffix(e.Name(), ".lock") && hold.Busy(filepath.Join(dir, e.Name())) {
			return n, fmt.Errorf("держатель стартует (замок %s занят, записи ещё нет) — повтори", e.Name())
		}
	}
	return n, nil
}

// heldRecords — записи procs, чьи держатели живы: держатель нынешнего договора жив, пока занят замок его записи. Про остальные записи —
// держатель умер без уборки, запись прежнего протокола (ни замка, ни метки загрузки у неё нет) — жив ли процесс, говорит ОС: жив — отказ,
// который называет запись и номера процессов, их останавливают руками; мёртв или запись прежней загрузки — снятию не мешает. Записи
// не убираются: папка удаляется целиком, а отказ должен повториться.
func heldRecords(dir string) ([]wire.WireProcRecord, error) {
	es, err := os.ReadDir(dir)
	if err != nil && !os.IsNotExist(err) {
		return nil, fmt.Errorf("папка записей о процессах не прочитана: %w", err)
	}
	var rs []wire.WireProcRecord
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
		if err != nil {
			return nil, fmt.Errorf("запись о процессе %s не читается (%v): чей процесс за ней, не узнать — проверь и убери её руками, затем повтори", e.Name(), err)
		}
		if r.Boot != "" && r.Boot != hold.Boot() {
			continue // прежняя загрузка: её процессов нет
		}
		now := r.Proto == wire.WireHoldProto
		if now && hold.Busy(filepath.Join(dir, wire.WireProcFileLock(r))) {
			rs = append(rs, r)
			continue
		}
		why := "её держатель мёртв, а процесс жив"
		if !now {
			why = fmt.Sprintf("запись прежнего протокола держателя (%d), её процесс или держатель жив", r.Proto)
		}
		for _, pid := range []int64{r.Pid, r.Holder} {
			if pid == r.Holder && now {
				continue // держатель нынешнего протокола мёртв: это сказал замок записи
			}
			alive, err := hold.Alive(int(pid))
			if err != nil {
				return nil, fmt.Errorf("запись %s: ОС не ответила, жив ли процесс записи — id %s, pid %d, держатель %d: %w", e.Name(), r.Id, r.Pid, r.Holder, err)
			}
			if alive {
				return nil, fmt.Errorf("запись %s: %s — id %s, pid %d, держатель %d: останови их руками и повтори", e.Name(), why, r.Id, r.Pid, r.Holder)
			}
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
	if h.exit.Left > 0 {
		return fmt.Errorf("после «убей» в его группе ОС осталось процессов: %d", h.exit.Left)
	}
	if gone, err := hold.WaitGone(int(r.Holder), heldWait); err != nil {
		return fmt.Errorf("ОС не ответила, вышел ли держатель: %w", err)
	} else if !gone {
		return fmt.Errorf("держатель не вышел за %v", heldWait)
	}
	return nil
}
