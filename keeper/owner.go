package main

// Держатель глазами Keeper: запустить программу держателя, подключиться хозяином по договору, вести курсор вывода и подтверждать его, закрыть ввод,
// убить дерево, получить выход. В выводе части Keeper читает одно — строку «готов» договора; в журнал вывод пишет держатель.
import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"

	"switchboard/keeper/files"
	"switchboard/keeper/hold"
	"switchboard/keeper/wire"
)

const (
	greetWait = wire.WireHoldGreetMs * time.Millisecond // подключение к держателю и его приветствие
	holdWrite = wire.WireHoldWriteMs * time.Millisecond // запись держателю
)

// partState — что Keeper помнит о запущенной части в parts.json: сборка, процесс и его держатель по ОС, курсор — последний обработанный
// кусок вывода, сказала ли часть «готов». Курсор и «готова» пишутся до подтверждения: после своего перезапуска Keeper знает, что уже обработал.
type partState struct {
	Build int `json:"build"`
	// Print и Needs — отпечаток кода и программы, с которыми часть запущена планом с частями: по ним Keeper видит, нужна ли смена.
	Print string `json:"print,omitempty"`
	Needs []need `json:"needs,omitempty"`
	Pid   int64  `json:"pid"`
	Start int64  `json:"start"`
	Boot  string `json:"boot"`
	Seen  int64  `json:"seen"`
	// State — «запущена» (started) или «готова» (ready), словами договора; пусто — запись писал Keeper, который «готов» не читал.
	State string `json:"state,omitempty"`
	// Raised — процесс поднят после падения: следующее падение — failed и после смены Keeper.
	Raised bool `json:"raised,omitempty"`
}

// savedParts — записи частей из parts.json; под замком записи: читатель не встречается с заменой файла.
func (k *Keeper) savedParts() map[string]partState {
	k.partsMu.Lock()
	defer k.partsMu.Unlock()
	return k.readParts()
}

// readParts — parts.json как есть; зовётся под partsMu.
func (k *Keeper) readParts() map[string]partState {
	m := map[string]partState{}
	if b, err := os.ReadFile(filepath.Join(k.home, "parts.json")); err == nil {
		json.Unmarshal(b, &m)
	}
	return m
}

// savePart — запись части в parts.json.
func (k *Keeper) savePart(name string, p partState) error {
	k.partsMu.Lock()
	defer k.partsMu.Unlock()
	m := k.readParts()
	m[name] = p
	b, _ := json.Marshal(m)
	return files.Write(filepath.Join(k.home, "parts.json"), b)
}

// forgetPart — записи части в parts.json больше нет.
func (k *Keeper) forgetPart(name string) error {
	k.partsMu.Lock()
	defer k.partsMu.Unlock()
	m := k.readParts()
	if _, ok := m[name]; !ok {
		return nil
	}
	delete(m, name)
	b, _ := json.Marshal(m)
	return files.Write(filepath.Join(k.home, "parts.json"), b)
}

// spawnHolder — программа держателя bin с аргументами args и окружением env; строка о себе — за предел wait, иначе держатель убит.
func spawnHolder(bin string, args, env []string, wait time.Duration) (wire.WireProcRecord, error) {
	var a wire.WireProcRecord
	cmd := exec.Command(bin, args...)
	cmd.Env = env
	var stderr bytes.Buffer
	cmd.Stderr = &stderr
	out, err := cmd.StdoutPipe()
	if err != nil {
		return a, err
	}
	hold.Detached(cmd)
	if err := cmd.Start(); err != nil {
		return a, err
	}
	line := make(chan string, 1)
	go func() { l, _ := bufio.NewReader(out).ReadString('\n'); line <- l }()
	select {
	case l := <-line:
		if l == "" {
			cmd.Wait()
			return a, fmt.Errorf("держатель не запустился: %s", strings.TrimSpace(stderr.String()))
		}
		go cmd.Wait() // держатель живёт сам; Wait забирает его, когда он выйдет
		return a, json.Unmarshal([]byte(l), &a)
	case <-time.After(wait):
		cmd.Process.Kill()
		go cmd.Wait()
		return a, fmt.Errorf("держатель не ответил за %v", wait)
	}
}

// held — соединение хозяина с держателем.
type held struct {
	c     net.Conn
	pid   int
	greet wire.WireHoldGreet
	done  chan struct{}      // закрыт: выход получен или связь оборвалась
	exit  *wire.WireHoldExit // nil — связь оборвалась без кадра выхода
	lost  string             // почему оборвалась
}

// attach — подключиться хозяином по записи о процессе: ключ с номером протокола, приветствие за срок; приветствие называет тот же процесс и
// тот же запуск держателя, что и запись. Кадры держателя читает watch.
func attach(rec wire.WireProcRecord) (*held, error) {
	c, err := net.DialTimeout("tcp", fmt.Sprintf("127.0.0.1:%d", rec.Port), greetWait)
	if err != nil {
		return nil, err
	}
	c.SetDeadline(time.Now().Add(greetWait))
	key, _ := json.Marshal(wire.WireHoldKey{Proto: wire.WireHoldProto, Key: rec.Key})
	hold.WriteFrame(c, wire.WireHoldFrameKey, key)
	t, b, err := hold.ReadFrame(c)
	var g wire.WireHoldGreet
	switch {
	case err != nil && os.IsTimeout(err):
		err = fmt.Errorf("держатель не ответил за %v", greetWait)
	case err != nil:
	case t != wire.WireHoldFrameGreet:
		err = fmt.Errorf("держатель отказал: %s", b)
	case json.Unmarshal(b, &g) != nil || g.Proto != wire.WireHoldProto || g.Pid != rec.Pid || g.Start != rec.Start:
		err = fmt.Errorf("приветствие держателя не сходится с записью о процессе: %s", b)
	}
	if err != nil {
		c.Close()
		return nil, err
	}
	c.SetDeadline(time.Time{})
	return &held{c: c, pid: int(g.Pid), greet: g, done: make(chan struct{})}, nil
}

// watch — кадры держателя до выхода или обрыва. seen — курсор: кусок с номером не больше него уже обработан прежним Keeper. Кусок новее
// курсора отдаётся unit — до сохранения: что в нём прочитано, ложится одной записью с курсором. Прочитанное подряд
// сохраняется (save) и только потом подтверждается; курсор, который больше подтверждённого держателем, подтверждается, как только пришёл кусок
// с его номером. Номер не следующий по порядку — связь закрыта. onDone — раньше, чем done.
func (h *held) watch(seen int64, unit func(b []byte), save func(seen int64) error, onDone func(*held)) {
	go func() {
		r := bufio.NewReaderSize(h.c, 64<<10)
		got, sent := h.greet.Acked, h.greet.Acked
		for h.exit == nil && h.lost == "" {
			t, b, err := hold.ReadFrame(r)
			if err != nil {
				h.lost = "связь с держателем оборвалась: " + err.Error()
				break
			}
			seq := got
			var out []byte
			switch t {
			case wire.WireHoldFrameOutput:
				seq, out, _ = hold.Unit(b)
			case wire.WireHoldFrameExit:
				var x wire.WireHoldExit
				json.Unmarshal(b, &x)
				h.exit, seq = &x, x.Seq
			case wire.WireHoldFrameRefuse:
				h.lost = "держатель отказал: " + string(b)
				continue
			default:
				continue
			}
			if seq != got+1 {
				h.exit, h.lost = nil, fmt.Sprintf("%s: кусок %d после %d", wire.WireHoldWordBadSeq, seq, got)
				break
			}
			got = seq
			if got > seen && t == wire.WireHoldFrameOutput {
				unit(out)
			}
			if got > seen && (r.Buffered() == 0 || h.exit != nil) {
				if err := save(got); err != nil {
					h.exit, h.lost = nil, "курсор вывода не записан: "+err.Error()
					break
				}
				seen = got
			}
			if got == seen && seen > sent {
				h.send(hold.AppendFrame(nil, wire.WireHoldFrameAck, seen, nil))
				sent = seen
			}
		}
		h.c.Close() // выход подтверждён: держатель убирает свою запись и выходит
		onDone(h)
		close(h.done)
	}()
}

func (h *held) send(frame []byte) {
	h.c.SetWriteDeadline(time.Now().Add(holdWrite))
	h.c.Write(frame)
}

func (h *held) closeInput() { h.send(hold.AppendFrame(nil, wire.WireHoldFrameClose, -1, nil)) }
func (h *held) kill()       { h.send(hold.AppendFrame(nil, wire.WireHoldFrameKill, -1, nil)) }

// why — выход словами: код, сигнал, остановка ОС, слово держателя, последняя строка stderr.
func (h *held) why() string {
	x := h.exit
	if x == nil {
		return h.lost
	}
	s := "код ?"
	if x.Signal != nil {
		s = "сигнал " + *x.Signal
	} else if x.Code != nil {
		s = fmt.Sprintf("код %d", *x.Code)
	}
	if x.OsStop {
		s = "остановка ОС: " + s
	}
	if x.Word != "" {
		s += " (" + x.Word + ")"
	}
	if x.Stderr != "" {
		s += ": " + x.Stderr
	}
	return s
}

// recordFile — файл записи о держателе части; имя — из договора.
func (k *Keeper) recordFile(name string) string {
	return filepath.Join(k.home, "procs", wire.WireProcFileRecord(wire.WireProcRecord{Id: name}))
}

// record — запись о держателе части; false — её нет или она не о держателе Keeper.
func (k *Keeper) record(name string) (wire.WireProcRecord, bool) {
	var r wire.WireProcRecord
	b, err := os.ReadFile(k.recordFile(name))
	return r, err == nil && json.Unmarshal(b, &r) == nil && r.Owner == "keeper" && r.Id == name
}

// records — записи о держателях частей Keeper в procs, по имени части.
func (k *Keeper) records() []wire.WireProcRecord {
	var rs []wire.WireProcRecord
	fs, _ := filepath.Glob(filepath.Join(k.home, "procs", "*.json"))
	for _, f := range fs {
		var r wire.WireProcRecord
		if b, err := os.ReadFile(f); err == nil && json.Unmarshal(b, &r) == nil && r.Owner == "keeper" && f == k.recordFile(r.Id) {
			rs = append(rs, r)
		}
	}
	return rs
}

// sweep — уборка procs перед тем, как записи читают: записи по договору, чьи держатели мертвы (убиты без уборки, прежняя загрузка).
// Жив ли держатель, говорит замок записи.
func (k *Keeper) sweep() {
	for _, r := range hold.Sweep(filepath.Join(k.home, "procs")) {
		k.note("proc_swept", "id", r.Id, "holder", r.Holder, "pid", r.Pid, "why", "держателя записи нет: замок записи свободен или запись прежней загрузки — запись убрана")
	}
}

// osGone — вопрос ОС «вышел ли процесс»: шов эталонов, где ОС на него не отвечает.
var osGone = hold.WaitGone

// gone — процесс вышел за предел остановки; иначе слово: не вышел за предел, ОС не ответила, жив ли он (её слово и код), или Keeper
// останавливается. Ответ ОС «не знаю» — отказ своим словом, а не «жив».
func (k *Keeper) gone(pid int) error {
	done := make(chan error, 1)
	go func() {
		ok, err := osGone(pid, k.o.Stop)
		switch {
		case err != nil:
			err = fmt.Errorf("ОС не ответила, вышел ли он: %w", err)
		case !ok:
			err = fmt.Errorf("не вышел за %v", k.o.Stop)
		}
		done <- err
	}()
	select {
	case err := <-done:
		return err
	case <-k.ctx.Done():
		return k.ctx.Err()
	}
}

// left — запись о держателе, чей кадр выхода этот Keeper получил: тот же процесс и тот же запуск держателя.
func (k *Keeper) left(name string, r wire.WireProcRecord) (ok bool) {
	k.locked(func() {
		x := k.parts[name]
		ok = x != nil && x.left != nil && x.left.greet.Pid == r.Pid && x.left.greet.Start == r.Start
	})
	return ok
}

// errUnconfirmed — новый процесс части запускается только после подтверждённого выхода прежнего.
func errUnconfirmed(name, why string) error {
	return fmt.Errorf("выход %s не подтверждён: %s", title(name), why)
}

// clear — подтверждённый выход прежнего процесса части перед запуском нового: кадр выхода уже получен либо нет ни держателя, ни процесса.
// Кадр выхода от держателя записи получен — выход процесса подтверждён им: ОС о процессе не спрашивают, номер вышедшего процесса она
// вправе отдать другому. Запись о держателе по договору, которого этот Keeper не ведёт (связь оборвалась без кадра выхода, приветствие
// не сошлось, курсор потерян), не снимается: процесс не вышел за предел остановки или ОС не ответила, вышел ли он, — отказ словом, второго
// процесса части рядом нет. Процесса нет, а держатель жив — он выходит после подтверждения выхода: Keeper ждёт его до предела остановки. Запись мёртвого держателя и запись прежней загрузки
// убирает уборка. Запись прежнего протокола — разовый переход (takeOld).
func (k *Keeper) clear(name string) error {
	r, ok := k.record(name)
	if !ok {
		return nil
	}
	if r.Proto != wire.WireHoldProto {
		return k.takeOld(name, r)
	}
	if r.Boot == hold.Boot() { // у записи прежней загрузки номера процессов — чужие
		if !k.left(name, r) {
			if err := k.gone(int(r.Pid)); err != nil {
				if k.ctx.Err() != nil {
					return k.ctx.Err()
				}
				return errUnconfirmed(name, fmt.Sprintf("процесс (pid %d) под держателем (pid %d), которого Keeper не ведёт, %v", r.Pid, r.Holder, err))
			}
		}
		k.sweep()
		if now, ok := k.record(name); ok && now.Start == r.Start {
			if err := k.gone(int(r.Holder)); err != nil {
				if k.ctx.Err() != nil {
					return k.ctx.Err()
				}
				return errUnconfirmed(name, fmt.Sprintf("держатель (pid %d) %v", r.Holder, err))
			}
		}
	}
	k.sweep()
	return nil
}

// takeOld — разовый переход: запись держателя Host прежнего протокола. С ним Keeper не говорит, замка у записи нет: жив ли держатель,
// говорит сам процесс с номером из записи — номер мог занять чужой. Живой держатель снимается средствами ОС: по сигналу остановки он
// закрывает ввод Host (в Windows сигнала нет — Host снимается вместе с держателем); Host не вышел за предел остановки — держатель снимается
// жёстко, Host не вышел и тогда — отказ словом; Host вышел — держатель снят, запись убрана.
func (k *Keeper) takeOld(name string, r wire.WireProcRecord) error {
	if hostHolder(int(r.Holder)) {
		alive, err := hold.Alive(int(r.Pid))
		if err != nil {
			return fmt.Errorf("прежний Host (pid %d): ОС не ответила, жив ли он: %w", r.Pid, err)
		}
		if alive {
			k.warn("host_takeover", "pid", r.Pid, "holder", r.Holder, "proto", r.Proto, "why", "Host под держателем прежнего протокола — держатель снимается средствами ОС")
			hold.Terminate(int(r.Holder))
			if err := k.gone(int(r.Pid)); err != nil {
				if k.ctx.Err() != nil {
					return k.ctx.Err()
				}
				// предел остановки вышел: держатель снимается жёстко — его процесс ОС снимает вместе с ним; не вышел и тогда — failed
				k.warn("host_takeover", "pid", r.Pid, "holder", r.Holder, "why", fmt.Sprintf("прежний Host после остановки его держателя %v — держатель снимается жёстко", err))
				hold.Kill(int(r.Holder))
				if err := k.gone(int(r.Pid)); err != nil {
					return fmt.Errorf("прежний Host (pid %d) и после жёсткого снятия его держателя (pid %d) %w", r.Pid, r.Holder, err)
				}
			}
		}
		hold.Kill(int(r.Holder))
		if err := k.gone(int(r.Holder)); err != nil {
			return fmt.Errorf("прежний держатель Host (pid %d) %w", r.Holder, err)
		}
	}
	os.Remove(k.recordFile(name))
	return nil
}
