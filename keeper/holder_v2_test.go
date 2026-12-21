package main

// Эталоны держателя по договору v2 на настоящих процессах: сценарии protocol/golden/wire.json (обрыв хозяина, обрыв кадра ввода, номер ввода),
// пределы, отказы словом, запись о процессе, замок.
import (
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"switchboard/keeper/hold"
	"switchboard/keeper/wire"
)

// goldenWire — сценарии договора.
type goldenWire struct {
	Crash struct {
		Units []struct {
			Seq  int64
			Text string
		}
		AfterSave, AfterSaveIdle, MidUnit, ExitSaved crashCase
	}
	InputCut struct {
		Lines []string
		First struct {
			Greet   struct{ In int64 }
			SentHex string
		}
		Holder struct {
			In   int64
			Pipe string
		}
		Second struct {
			Greet   struct{ In int64 }
			SentHex string
		}
		Pipe string
	}
	InputOnce []struct {
		About string
		Mark  struct{ Start, Seq int64 }
		Greet struct{ Start, In int64 }
		Is    string
	}
}

type crashCase struct {
	First struct {
		Greet   struct{ Acked int64 }
		Sent    []int64
		Exit    int64
		AckSent int64
	}
	Second struct {
		Greet    struct{ Acked int64 }
		AckFirst int64
		Sent     []int64
		Takes    []string
		Exit     int64
		ExitTake string
		Ack      int64
	}
}

func golden(t *testing.T) goldenWire {
	t.Helper()
	var g goldenWire
	b, err := os.ReadFile("../protocol/golden/wire.json")
	if err == nil {
		err = json.Unmarshal(b, &g)
	}
	if err != nil || len(g.Crash.Units) == 0 || len(g.InputCut.Lines) == 0 || len(g.InputOnce) == 0 {
		t.Fatalf("сценарии договора не прочитаны: %v", err)
	}
	return g
}

// catHolder — держатель с процессом, который пишет в вывод свой ввод байт в байт: кусок вывода — строка, которую дал тест.
func catHolder(t *testing.T, env ...string) (heldFile, <-chan struct{}, *fleet) {
	t.Helper()
	home := t.TempDir()
	t.Cleanup(func() { killHolders(home) })
	f := newFleet(t)
	h, exited := holdApp(t, home, sessID, "host", append([]string{"KEEPER_TEST_SAID=" + f.srv.URL + "/said", "KEEPER_TEST_APP=cat", "KEEPER_TEST_OWNER_WAIT=1h"}, env...)...)
	return h, exited, f
}

// Сценарии «хозяин упал после обработки до подтверждения» — половина держателя: прежний хозяин получил куски и подтвердил не все, новый
// получает приветствие с последним подтверждённым и заново всё после него, включая кусок, обработанный наполовину; выход — следующим номером.
func TestGoldenCrashHolderResendsAfterAcked(t *testing.T) {
	g := golden(t)
	for name, c := range map[string]crashCase{"afterSave": g.Crash.AfterSave, "afterSaveIdle": g.Crash.AfterSaveIdle, "midUnit": g.Crash.MidUnit, "exitSaved": g.Crash.ExitSaved} {
		t.Run(name, func(t *testing.T) {
			h, exited, _ := catHolder(t)
			text := func(seq int64) string { return g.Crash.Units[seq-1].Text }
			// take — хозяин получает единицы want по порядку: куски — с текстом сценария, exit — выход этим номером
			take := func(o *ownerConn, want []int64, exit int64) {
				t.Helper()
				for _, seq := range want {
					if out, _ := o.read(text(seq)); out != text(seq) || o.got != seq {
						t.Fatalf("кусок %d: пришёл %q номером %d", seq, out, o.got)
					}
				}
				if exit != 0 {
					if out, x := o.read(""); x == nil || x.Seq != exit || out != "" || x.Left != 0 {
						t.Fatalf("выход: %+v, вывод перед ним %q; ждали номер %d", x, out, exit)
					}
				}
			}
			first, greet := attachHeld(t, h)
			first.quiet = true
			if greet.Acked != c.First.Greet.Acked {
				t.Fatalf("первое приветствие: %+v", greet)
			}
			for _, seq := range c.First.Sent {
				first.input(text(seq))
			}
			if c.First.Exit != 0 {
				hold.WriteFrame(first.c, 'c', nil)
			}
			take(first, c.First.Sent, c.First.Exit)
			first.ack(c.First.AckSent)
			first.settle()
			// прежний хозяин упал: подтверждение дошло — новое приветствие его называет
			second, greet := attachHeld(t, h)
			second.quiet = true
			if greet.Acked != c.Second.Greet.Acked || greet.Start != h.Start {
				t.Fatalf("второе приветствие: %+v, ждали acked %d", greet, c.Second.Greet.Acked)
			}
			// чего прежний хозяин не видел, процесс пишет уже при новом
			for _, seq := range c.Second.Sent {
				if seq > c.First.Sent[len(c.First.Sent)-1] {
					second.input(text(seq))
				}
			}
			if c.Second.Exit != 0 && c.First.Exit == 0 {
				hold.WriteFrame(second.c, 'c', nil)
			}
			take(second, c.Second.Sent, c.Second.Exit)
			if !reflect.DeepEqual(second.seqs, append(append([]int64{}, c.Second.Sent...), tail(c.Second.Exit)...)) {
				t.Fatalf("новому хозяину пришли единицы %v, ждали куски %v и выход %d", second.seqs, c.Second.Sent, c.Second.Exit)
			}
			second.ack(c.Second.Ack)
			if c.Second.Exit != 0 {
				waitChan(t, "держатель вышел по подтверждению выхода", exited)
				return
			}
			// подтверждённое освобождено: третье приветствие называет его
			second.settle()
			_, greet = attachHeld(t, h)
			if greet.Acked != c.Second.Ack {
				t.Fatalf("после подтверждения %d приветствие называет %d", c.Second.Ack, greet.Acked)
			}
		})
	}
}

func tail(exit int64) []int64 {
	if exit == 0 {
		return nil
	}
	return []int64{exit}
}

// Сценарий «кадр ввода оборван посреди»: принята только целая строка — в трубе процесса ровно она; новый хозяин видит её номер в
// приветствии, досылает вторую — обе строки у процесса по разу.
func TestGoldenInputCutOnlyWholeLinesReachProcess(t *testing.T) {
	g := golden(t).InputCut
	h, _, _ := catHolder(t)
	first, greet := attachHeld(t, h)
	first.quiet = true
	if greet.In != g.First.Greet.In {
		t.Fatalf("первое приветствие: %+v", greet)
	}
	sent, _ := hex.DecodeString(g.First.SentHex)
	first.c.Write(sent)
	// процесс пишет в вывод то, что получил вводом: первая строка дошла
	if out, _ := first.read(g.Lines[0]); out != g.Holder.Pipe {
		t.Fatalf("в трубе процесса после обрыва: %q, ждали %q", out, g.Holder.Pipe)
	}
	first.c.Close()
	second, greet := attachHeld(t, h)
	if greet.In != g.Holder.In || greet.In != g.Second.Greet.In {
		t.Fatalf("приветствие после обрыва кадра: in %d, ждали %d", greet.In, g.Holder.In)
	}
	sent, _ = hex.DecodeString(g.Second.SentHex)
	second.c.Write(sent)
	hold.WriteFrame(second.c, 'c', nil)
	// прежний хозяин ничего не подтвердил: новый получает весь вывод процесса — всё, что дошло до его трубы
	out, exit := second.read("")
	if exit == nil || out != g.Pipe {
		t.Fatalf("в трубе процесса: %q, ждали %q; выход %+v", out, g.Pipe, exit)
	}
}

// Сценарии «строка ввода уходит один раз» — половина держателя: приветствие называет номер последней принятой строки и старт держателя,
// по ним хозяин судит о своей отметке; у другого держателя старт другой.
func TestGoldenInputOnceGreetNamesAcceptedLine(t *testing.T) {
	g := golden(t).InputOnce
	h, _, _ := catHolder(t)
	o, greet := attachHeld(t, h)
	for _, c := range g {
		if c.Mark.Start != c.Greet.Start {
			other, _, _ := catHolder(t)
			if other.Start == h.Start && other.Holder == h.Holder {
				t.Fatalf("%s: у другого держателя тот же старт %d", c.About, other.Start)
			}
			continue
		}
		for o.in < c.Greet.In {
			o.input(fmt.Sprintf("строка %d\n", o.in+1))
		}
		o.read(fmt.Sprintf("строка %d\n", c.Greet.In))
		o.c.Close()
		o, greet = attachHeld(t, h)
		is := "sent"
		if greet.In < c.Mark.Seq {
			is = "send"
		}
		if greet.In != c.Greet.In || greet.Start != h.Start || is != c.Is {
			t.Fatalf("%s: приветствие in %d start %d (запись %d) — суждение %s, ждали in %d и %s", c.About, greet.In, greet.Start, h.Start, is, c.Greet.In, c.Is)
		}
	}
}

// Буфер полон: хозяина нет, процесс пишет больше предела неподтверждённого — держатель перестаёт читать трубу (процесс стоит в записи),
// строки в журнале все; пришёл хозяин — номера идут подряд, весь вывод цел.
func TestHolderStopsReadingWhenBufferFull(t *testing.T) {
	home := t.TempDir()
	t.Cleanup(func() { killHolders(home) })
	f := newFleet(t)
	const flood = 40 << 20 // больше предела буфера (32 МиБ) и трубы
	h, _ := holdApp(t, home, "host", "keeper", "KEEPER_TEST_SAID="+f.srv.URL+"/said", "KEEPER_TEST_APP=flood", fmt.Sprintf("KEEPER_TEST_FLOOD=%d", flood), "KEEPER_TEST_PROBE=full")
	f.b.until(t, "держатель перестал читать трубу", func() bool { return f.saidWith("full ") })
	if f.saidHas("flooded") {
		t.Fatal("процесс дописал вывод больше предела без хозяина: держатель держит его весь в памяти")
	}
	// в журнале — всё, что держатель успел прочитать: по строке на кусок, включая последний перед остановкой
	var held int64
	f.locked(func() {
		for _, w := range f.said {
			fmt.Sscanf(w, "full %d", &held)
		}
	})
	j, _ := filepath.Glob(filepath.Join(home, "journal", "*.jsonl"))
	text, _ := os.ReadFile(j[0])
	if n := int64(strings.Count(string(text), `"msg":"out"`)); n != held {
		t.Fatalf("строк вывода в журнале %d, кусков у держателя %d", n, held)
	}
	o, _ := attachHeld(t, h)
	defer o.c.Close()
	last := fmt.Sprintf("flood %08d ", flood/floodLine-1)
	out, _ := o.read(last + strings.Repeat("x", floodLine-16) + "\n") // read сверяет: каждый номер — следующий
	if lines := strings.Count(out, "\n"); lines != 1+flood/floodLine || o.got != int64(lines) {
		t.Fatalf("после подключения хозяина: строк %d, последний номер %d, ждали %d", lines, o.got, 1+flood/floodLine)
	}
	f.b.until(t, "процесс дописал вывод", func() bool { return f.saidHas("flooded") })
}

// Отказы словом: чужой номер протокола — proto; строка ввода не следующим номером — bad_seq; подтверждение того, чего этому хозяину не слали, — bad_seq.
func TestHolderRefusesByWord(t *testing.T) {
	h, _, _ := catHolder(t)
	c := knock(t, h, 1)
	if word := refused(t, c); word != "proto" {
		t.Fatalf("чужой номер протокола: %q", word)
	}
	o, _ := attachHeld(t, h)
	putUnit(o.c, wire.WireHoldFrameInput, 2, []byte("мимо\n"))
	if word := refused(t, o.c); word != "bad_seq" {
		t.Fatalf("строка ввода номером 2 при in = 0: %q", word)
	}
	o, greet := attachHeld(t, h)
	if greet.In != 0 {
		t.Fatalf("отказанная строка принята: in %d", greet.In)
	}
	o.ack(1)
	if word := refused(t, o.c); word != "bad_seq" {
		t.Fatalf("подтверждение куска, которого не слали: %q", word)
	}
}

// Очередь ввода полна: процесс ввод не читает — отказ input_full и закрытое соединение; «убей» от следующего подключения проходит.
func TestInputFullRefusedAndKillStillPasses(t *testing.T) {
	home := t.TempDir()
	t.Cleanup(func() { killHolders(home) })
	f := newFleet(t)
	h, _ := holdApp(t, home, sessID, "host", "KEEPER_TEST_SAID="+f.srv.URL+"/said", "KEEPER_TEST_APP=mute")
	f.b.until(t, "процесс запущен и ввод не читает", func() bool { return f.saidHas("mute") })
	o, _ := attachHeld(t, h)
	line := []byte(strings.Repeat("x", 1<<20-1) + "\n")
	go func() {
		for i := 0; i < 40; i++ { // 40 МиБ: больше предела очереди (32 МиБ) и трубы
			o.input(string(line))
		}
	}()
	if word := refused(t, o.c); word != "input_full" {
		t.Fatalf("очередь ввода полна: %q", word)
	}
	if _, err := o.c.Read(make([]byte, 1)); err == nil {
		t.Fatal("соединение после отказа не закрыто")
	}
	second, greet := attachHeld(t, h)
	defer second.c.Close()
	if greet.In == 0 || greet.In >= 40 {
		t.Fatalf("принято строк %d: ждали больше нуля и меньше посланных", greet.In)
	}
	hold.WriteFrame(second.c, 'k', nil)
	if _, exit := second.read(""); exit == nil || exit.Signal == nil {
		t.Fatalf("выход после «убей» при полной очереди ввода: %+v", exit)
	}
	gone(t, "процесс", h.Pid)
}

// Кадр вытесненного хозяина, прочитанный до вытеснения, а взятый после нового приветствия, не применяется: его «убей» процесс не снимает.
func TestEvictedOwnerFrameNotApplied(t *testing.T) {
	h, _, f := catHolder(t, "KEEPER_TEST_PROBE=take")
	first, _ := attachHeld(t, h)
	release := f.gate("take ")
	hold.WriteFrame(first.c, 'k', nil)
	f.b.until(t, "держатель прочитал кадр прежнего хозяина", func() bool { return f.saidWith("take ") })
	second, _ := attachHeld(t, h)
	defer second.c.Close()
	release()
	second.input("жив\n")
	hold.WriteFrame(second.c, 'c', nil)
	out, exit := second.read("")
	if exit == nil || exit.Signal != nil || exit.Code == nil || *exit.Code != 0 || out != "жив\n" {
		t.Fatalf("«убей» вытесненного хозяина применён: выход %+v, вывод %q", exit, out)
	}
}

// Кусок, запись которого прежнему хозяину не удалась (он вытеснен посреди записи), приходит новому хозяину на своём месте — раньше следующего.
func TestUnitOfFailedWriteGoesToNextOwnerInOrder(t *testing.T) {
	h, _, f := catHolder(t, "KEEPER_TEST_PROBE=write")
	first, _ := attachHeld(t, h)
	first.quiet = true
	first.input("раз\n")
	first.read("раз\n")
	release := f.gate("write 2")
	first.input("два\n")
	f.b.until(t, "держатель стоит перед записью куска 2 прежнему хозяину", func() bool { return f.saidHas("write 2") })
	second, greet := attachHeld(t, h)
	defer second.c.Close()
	release()
	second.input("три\n")
	out, _ := second.read("три\n")
	if greet.Acked != 0 || out != "раз\nдва\nтри\n" || !reflect.DeepEqual(second.seqs, []int64{1, 2, 3}) {
		t.Fatalf("новому хозяину: приветствие %+v, вывод %q номерами %v", greet, out, second.seqs)
	}
}

// Хвост без перевода строки перед выходом — кусок; строка длиннее предела идёт кусками не длиннее предела, склейка — та же строка байт
// в байт; процесс живёт и выходит сам (Codex 21 дек.: сессию сняли за строку вывода больше 16 МиБ).
func TestTailUnitAndTooLargeLine(t *testing.T) {
	home := t.TempDir()
	t.Cleanup(func() { killHolders(home) })
	h, _ := holdApp(t, home, sessID, "host", "KEEPER_TEST_APP=tail")
	o, _ := attachHeld(t, h)
	hold.WriteFrame(o.c, 'c', nil)
	out, exit := o.read("")
	if exit == nil || !strings.HasSuffix(out, "\nbye") || exit.Seq != 3 || !reflect.DeepEqual(o.seqs, []int64{1, 2, 3}) {
		t.Fatalf("хвост без перевода строки: вывод %q, номера %v, выход %+v", out, o.seqs, exit)
	}
	big, _, _ := catHolder(t)
	o, _ = attachHeld(t, big)
	defer o.c.Close()
	part := []byte(strings.Repeat("x", 8<<20)) // три куска ввода без перевода строки — одна строка вывода длиннее 16 МиБ
	for i := 0; i < 3; i++ {
		o.in++
		putUnit(o.c, wire.WireHoldFrameInput, o.in, part)
	}
	o.in++
	putUnit(o.c, wire.WireHoldFrameInput, o.in, []byte("\nпосле\n"))
	first := o.got
	out, exit = o.read("после\n")
	if want := strings.Repeat("x", 24<<20) + "\nпосле\n"; exit != nil || out != want || o.got-first < 3 {
		t.Fatalf("строка длиннее предела: выход %+v, вывод %d байт из %d, кусков %d", exit, len(out), len(want), o.got-first)
	}
	hold.WriteFrame(o.c, 'c', nil)
	out, exit = o.read("")
	if exit == nil || exit.Code == nil || *exit.Code != 0 || exit.Signal != nil || out != "" {
		t.Fatalf("после длинной строки процесс вышел не сам: выход %+v, вывод %q", exit, out)
	}
}

// Под тем же номером сессии встал новый держатель, пока прежний уходит: прежний свою запись не находит и запись нового не трогает.
func TestLeavingHolderKeepsRecordOfNewOne(t *testing.T) {
	home := t.TempDir()
	t.Cleanup(func() { killHolders(home) })
	f := newFleet(t)
	release := f.gate("leave ")
	old, exited := holdApp(t, home, sessID, "host", "KEEPER_TEST_SAID="+f.srv.URL+"/said", "KEEPER_TEST_APP=quit", "KEEPER_TEST_PROBE=leave")
	o, _ := attachHeld(t, old)
	if _, exit := o.read(""); exit == nil {
		t.Fatal("нет кадра выхода")
	}
	f.b.until(t, "прежний держатель отдал выход и стоит перед уборкой записи", func() bool { return f.saidWith("leave ") })
	now, _ := holdApp(t, home, sessID, "host")
	release()
	waitChan(t, "прежний держатель вышел", exited)
	rec, ok := heldOf(home, sessID)
	if !ok || rec.Holder != now.Holder || rec.Start != now.Start || rec.Holder == old.Holder {
		t.Fatalf("запись после выхода прежнего держателя: %+v (есть: %v); новый держатель %+v", rec, ok, now)
	}
	// новый держатель жив и принимает хозяина по этой записи
	if _, greet := attachHeld(t, rec); greet.Pid != now.Pid {
		t.Fatalf("приветствие нового держателя: %+v", greet)
	}
	// у каждого держателя свой замок записи: прежний свой файл убрал, замок нового занят — сверка говорит «жив»
	procs := filepath.Join(home, "procs")
	if _, err := os.Stat(filepath.Join(procs, wire.WireProcFileLock(wire.WireProcRecord{Id: sessID, Start: old.Start}))); !os.IsNotExist(err) {
		t.Fatalf("файл замка прежнего держателя остался: %v", err)
	}
	if !hold.Check(procs, recordOf(t, home, sessID)) {
		t.Fatal("сверка сочла новый держатель мёртвым: его замок записи свободен")
	}
}

// recordOf — запись о процессе, как её читает Keeper.
func recordOf(t *testing.T, home, id string) wire.WireProcRecord {
	t.Helper()
	var r wire.WireProcRecord
	b, err := os.ReadFile(filepath.Join(home, "procs", id+".json"))
	if err == nil {
		err = json.Unmarshal(b, &r)
	}
	if err != nil {
		t.Fatalf("запись %s: %v", id, err)
	}
	return r
}

// Замок записи: жив ли держатель, говорит замок ОС на файле-соседе записи, а не pid. Держатель жив — замок занят, запись на месте; держатель
// убит без уборки — замок берётся, сверка убирает запись и файл замка.
func TestRecordLockTellsWhetherHolderLives(t *testing.T) {
	home := t.TempDir()
	t.Cleanup(func() { killHolders(home) })
	procs := filepath.Join(home, "procs")
	h, exited := holdApp(t, home, sessID, "host", "KEEPER_TEST_OWNER_WAIT=1h")
	r := recordOf(t, home, sessID)
	lock := filepath.Join(procs, wire.WireProcFileLock(r))
	if _, err := os.Stat(lock); err != nil || filepath.Base(lock) != fmt.Sprintf("%s.%d.lock", sessID, h.Start) {
		t.Fatalf("файл замка записи %s: %v", lock, err)
	}
	if _, ok := heldOf(home, sessID); !hold.Check(procs, r) || !ok {
		t.Fatalf("держатель жив: сверка сказала «мёртв» или убрала запись (есть: %v)", ok)
	}
	hold.Kill(int(h.Holder))
	waitChan(t, "держатель снят", exited)
	gone(t, "держатель", h.Holder)
	if _, ok := heldOf(home, sessID); !ok {
		t.Fatal("убитый держатель убрал свою запись: проверять нечего")
	}
	if hold.Check(procs, r) {
		t.Fatal("держатель убит, а сверка говорит «жив»")
	}
	if _, ok := heldOf(home, sessID); ok {
		t.Fatal("запись убитого держателя осталась после сверки")
	}
	if _, err := os.Stat(lock); !os.IsNotExist(err) {
		t.Fatalf("файл замка убитого держателя остался: %v", err)
	}
}

// Уборка procs: запись прежней загрузки убрана с её замком; запись живого держателя, запись прежнего протокола и файл замка без записи
// (так выглядит стартующий держатель) — на месте.
func TestSweepRemovesDeadRecordsOnly(t *testing.T) {
	home := t.TempDir()
	t.Cleanup(func() { killHolders(home) })
	procs := filepath.Join(home, "procs")
	holdApp(t, home, sessID, "host", "KEEPER_TEST_OWNER_WAIT=1h")
	live := recordOf(t, home, sessID)
	stale := wire.WireProcRecord{Id: "s-00000000-0000-4000-8000-000000000002", Owner: "host", Proto: wire.WireHoldProto, Holder: int64(deadPid(t)), Pid: int64(deadPid(t)), Start: 1796300000000, Boot: "прежняя загрузка", Port: 1, Key: "6b6579"}
	write := func(name string, v any) string { return fakeRecord(t, home, name, v) }
	staleFile := write(wire.WireProcFileRecord(stale), stale)
	staleLock := write(wire.WireProcFileLock(stale), nil)
	orphan := write(wire.WireProcFileLock(wire.WireProcRecord{Id: "s-00000000-0000-4000-8000-000000000003", Start: 7}), nil)
	old := write("site@laptop.json", map[string]any{"id": "site@laptop", "owner": "host", "pid": deadPid(t), "port": 2, "key": "6b6579"})
	swept := hold.Sweep(procs)
	if len(swept) != 1 || swept[0].Id != stale.Id {
		t.Fatalf("убраны записи %+v — ждали одну, прежней загрузки", swept)
	}
	for _, file := range []string{staleFile, staleLock} {
		if _, err := os.Stat(file); !os.IsNotExist(err) {
			t.Errorf("%s остался после уборки: %v", filepath.Base(file), err)
		}
	}
	for _, file := range []string{old, orphan, filepath.Join(procs, wire.WireProcFileRecord(live)), filepath.Join(procs, wire.WireProcFileLock(live))} {
		if _, err := os.Stat(file); err != nil {
			t.Errorf("%s убран уборкой: %v", filepath.Base(file), err)
		}
	}
	if _, greet := attachHeld(t, heldFile{Port: live.Port, Key: live.Key}); greet.Pid != live.Pid {
		t.Fatalf("живой держатель после уборки: %+v", greet)
	}
}

// Держатель Host убит без уборки: запись осталась, замок свободен. Keeper перед запуском Host убирает запись уборкой — второго Host рядом
// нет, старую запись никто не принимает за живого держателя, снимать средствами ОС некого.
func TestKeeperSweepsRecordOfKilledHostHolder(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("Host сборки 1 работает", running(k, 1))
	was, _ := heldOf(s.home, "host")
	hold.Kill(int(was.Holder))
	gone(t, "держатель Host", was.Holder)
	s.until("запись убитого держателя убрана уборкой", func() bool { return s.n("proc_swept", "id", "host") == 1 })
	s.until("Host поднят заново", func() bool {
		now, ok := heldOf(s.home, "host")
		return ok && now.Holder != was.Holder && running(k, 1)()
	})
	if s.n("host_takeover") != 0 || s.n("host_start") != 2 {
		t.Fatalf("после гибели держателя: снятий средствами ОС %d, запусков Host %d", s.n("host_takeover"), s.n("host_start"))
	}
}

// Замок «один на папку»: второй держатель с тем же файлом — слово locked, процесс не запущен; процесс первого вышел — замок свободен уже к
// его кадру выхода, хотя сам держатель ещё ждёт подтверждения.
func TestLockOnePerFolder(t *testing.T) {
	home := t.TempDir()
	t.Cleanup(func() { killHolders(home) })
	lock := filepath.Join(home, "one.lock")
	first, firstExited, _ := holdWith(t, home, []string{"--id", sessID, "--owner", "host", "--lock", lock, "--program", "claude,2.3.332,/x/claude"}, "KEEPER_TEST_OWNER_WAIT=1h")
	if first.Port == 0 || len(first.Programs) != 2 || first.Programs[0].Name != "holder" || first.Programs[1].Path != "/x/claude" {
		t.Fatalf("первый держатель: %+v", first)
	}
	other := "s-00000000-0000-4000-8000-000000000002"
	second, _, said := holdWith(t, home, []string{"--id", other, "--owner", "host", "--lock", lock})
	if _, ok := heldOf(home, other); second.Port != 0 || ok || !strings.Contains(said(), "locked") {
		t.Fatalf("второй держатель с занятым замком: запись %+v, слова %q", second, said())
	}
	o, _ := attachHeld(t, first)
	o.quiet = true
	hold.WriteFrame(o.c, 'c', nil)
	if _, exit := o.read(""); exit == nil {
		t.Fatal("нет кадра выхода")
	}
	select {
	case <-firstExited:
		t.Fatal("первый держатель вышел без подтверждения выхода")
	default:
	}
	third, _, said := holdWith(t, home, []string{"--id", other, "--owner", "host", "--lock", lock})
	if third.Port == 0 {
		t.Fatalf("замок занят после выхода процесса первого держателя: %s", said())
	}
}

/* ===== Keeper — хозяин держателя Host ===== */

// Сценарии «хозяин упал после обработки до подтверждения» — половина хозяина-Keeper: кусок не новее курсора не обрабатывается второй раз,
// курсор подтверждается, как только пришла единица с его номером, новое сохраняется до подтверждения.
func TestGoldenCrashKeeperOwnerSkipsSeenAndAcks(t *testing.T) {
	g := golden(t)
	for name, c := range map[string]crashCase{"afterSave": g.Crash.AfterSave, "afterSaveIdle": g.Crash.AfterSaveIdle, "midUnit": g.Crash.MidUnit, "exitSaved": g.Crash.ExitSaved} {
		t.Run(name, func(t *testing.T) {
			// курсор прежнего хозяина: что он успел сохранить
			seen := c.Second.Greet.Acked
			if c.Second.AckFirst != 0 {
				seen = c.Second.AckFirst
			} else if c.Second.ExitTake == "skip" {
				seen = c.Second.Exit
			}
			ln, err := net.Listen("tcp", "127.0.0.1:0")
			if err != nil {
				t.Fatal(err)
			}
			defer ln.Close()
			rec := wire.WireProcRecord{Proto: 2, Pid: int64(deadPid(t)), Start: 1796300000000, Port: int64(ln.Addr().(*net.TCPAddr).Port), Key: "6b6579"}
			acks := make(chan []int64, 1)
			go func() { // держатель сценария: приветствие, куски после подтверждённого, выход; читает подтверждения до последнего
				conn, err := ln.Accept()
				if err != nil {
					return
				}
				defer conn.Close()
				conn.SetDeadline(testDeadline(t))
				hold.ReadFrame(conn)
				greet, _ := json.Marshal(map[string]any{"proto": 2, "pid": rec.Pid, "start": rec.Start, "acked": c.Second.Greet.Acked, "in": 0})
				hold.WriteFrame(conn, 'h', greet)
				for _, seq := range c.Second.Sent {
					putUnit(conn, wire.WireHoldFrameOutput, seq, []byte(g.Crash.Units[seq-1].Text))
				}
				if c.Second.Exit != 0 {
					x, _ := json.Marshal(map[string]any{"seq": c.Second.Exit, "code": 0, "signal": nil, "stderr": "", "left": 0})
					hold.WriteFrame(conn, 'x', x)
				}
				var got []int64
				for len(got) == 0 || got[len(got)-1] != c.Second.Ack {
					typ, b, err := hold.ReadFrame(conn)
					if err != nil {
						break
					}
					if typ == 'r' {
						seq, _, _ := hold.Unit(b)
						got = append(got, seq)
					}
				}
				acks <- got
			}()
			h, err := attach(rec)
			if err != nil {
				t.Fatal(err)
			}
			var saves []int64
			h.watch(seen, func([]byte) {}, func(n int64) error { saves = append(saves, n); return nil }, func(*held) {})
			var got []int64
			select {
			case got = <-acks:
			case <-testLimit(t):
				t.Fatal("держатель сценария не дождался подтверждений")
			}
			waitChan(t, "хозяин кончил чтение", h.done)
			if len(got) == 0 || got[len(got)-1] != c.Second.Ack || (c.Second.AckFirst != 0 && got[0] != c.Second.AckFirst) {
				t.Fatalf("подтверждения %v: ждали первым %d, последним %d", got, c.Second.AckFirst, c.Second.Ack)
			}
			for i, n := range saves {
				if n <= seen || (i > 0 && n <= saves[i-1]) {
					t.Fatalf("курсор %d: сохранения %v — кусок не новее курсора обработан второй раз", seen, saves)
				}
			}
			if want := c.Second.Ack > seen; want != (len(saves) > 0) || (want && saves[len(saves)-1] != c.Second.Ack) {
				t.Fatalf("курсор %d, последнее подтверждение %d: сохранения %v", seen, c.Second.Ack, saves)
			}
		})
	}
}

// Перезапуск Keeper до и после подтверждения: Host не перезапускается, курсор — из parts.json. После подтверждения — курсор и держатель
// сходятся; новый кусок без хозяина — берётся и подтверждается; курсор сохранён, а подтверждение не ушло — кусок приходит снова, не
// обрабатывается второй раз и подтверждается.
func TestKeeperRestartKeepsHostAndCursor(t *testing.T) {
	s := newStand(t)
	t.Setenv("KEEPER_TEST_SAID", s.f.srv.URL+"/said")
	t.Setenv("KEEPER_TEST_PROBE", "acked")
	release := s.f.gate("more")
	s.f.setPlan(s.f.hostPlan(1, "more", nil))
	k := s.start()
	s.until("Host сборки 1 работает", running(k, 1))
	s.until("первый кусок вывода Host обработан", func() bool { return s.f.saidHas("acked 1") })
	h, _ := heldOf(s.home, "host")
	k.Stop()
	// после подтверждения: новый Keeper продолжает с курсора
	k = s.start()
	s.until("новый Keeper подключился к держателю Host", func() bool { return s.n("adopt") == 1 })
	if p := partsOf(s.home)["host"]; p.Seen != 1 || s.n("adopt", "seen", 1, "acked", 1) != 1 || !running(k, 1)() {
		t.Fatalf("подключение после подтверждения: курсор %+v и подтверждённое не сошлись: %v", p, s.lines)
	}
	k.Stop()
	// до обработки: кусок 2 появился без хозяина — новый Keeper берёт его и подтверждает
	release()
	k = s.start()
	s.until("кусок 2 обработан", func() bool { return s.f.saidHas("acked 2") })
	if p := partsOf(s.home)["host"]; p.Seen != 2 {
		t.Fatalf("курсор в parts.json к подтверждению куска 2: %+v", p)
	}
	k.Stop()
	o, greet := attachHeld(t, h)
	o.c.Close()
	if greet.Acked != 2 {
		t.Fatalf("держатель после Keeper: подтверждено %d, ждали 2", greet.Acked)
	}
	if now, _ := heldOf(s.home, "host"); now.Pid != h.Pid || !alive(h.Pid) || s.n("host_start") != 1 {
		t.Fatalf("Host перезапущен: был pid %d, стал %d, запусков %d", h.Pid, now.Pid, s.n("host_start"))
	}
}

// Курсор сохранён, а подтверждение не ушло (Keeper упал между ними): кусок приходит новому Keeper снова, курсор тот же, держатель получает
// подтверждение; Host не перезапускается.
func TestKeeperCrashBetweenSaveAndAck(t *testing.T) {
	s := newStand(t)
	t.Setenv("KEEPER_TEST_SAID", s.f.srv.URL+"/said")
	t.Setenv("KEEPER_TEST_PROBE", "acked")
	release := s.f.gate("more")
	s.f.setPlan(s.f.hostPlan(1, "more", nil))
	k := s.start()
	s.until("Host сборки 1 работает", running(k, 1))
	s.until("первый кусок вывода Host обработан", func() bool { return s.f.saidHas("acked 1") })
	h, _ := heldOf(s.home, "host")
	k.Stop()
	release()
	// кусок 2 лежит у держателя неподтверждённым; прежний Keeper «успел» записать курсор
	o, _ := attachHeld(t, h)
	o.quiet = true
	o.read("host more")
	o.c.Close()
	var parts map[string]map[string]any
	b, _ := os.ReadFile(filepath.Join(s.home, "parts.json"))
	json.Unmarshal(b, &parts)
	parts["host"]["seen"] = 2
	b, _ = json.Marshal(parts)
	os.WriteFile(filepath.Join(s.home, "parts.json"), b, 0o600)
	k = s.start()
	s.until("новый Keeper подключился к держателю Host", func() bool { return s.n("adopt") == 1 })
	if s.n("adopt", "seen", 2, "acked", 1) != 1 || !running(k, 1)() {
		t.Fatalf("подключение: ждали курсор 2 при подтверждённом 1: %v", s.lines)
	}
	s.until("держатель получил подтверждение куска 2", func() bool { return s.f.saidHas("acked 2") })
	if p := partsOf(s.home)["host"]; p.Seen != 2 {
		t.Fatalf("курсор в parts.json: %+v", p)
	}
	k.Stop()
	if now, _ := heldOf(s.home, "host"); now.Pid != h.Pid || !alive(h.Pid) || s.n("host_start") != 1 {
		t.Fatalf("Host перезапущен: был pid %d, стал %d, запусков %d", h.Pid, now.Pid, s.n("host_start"))
	}
}

// Переход: запись procs/host.json прежнего протокола при живом процессе. Keeper со старым держателем не говорит и второй Host рядом не
// поднимает: снимает старый держатель средствами ОС, дожидается выхода прежнего Host и поднимает Host обычной цепочкой — Host один.
func TestOldHostRecordIsTakenDownBeforeNewHost(t *testing.T) {
	s := newStand(t)
	old, oldExited := holdApp(t, s.home, "host", "keeper")
	// запись, какой её писал прежний держатель: без номера протокола, времени создания и метки загрузки
	b, _ := json.Marshal(map[string]any{"id": "host", "owner": "keeper", "pid": old.Pid, "holder": old.Holder, "port": old.Port, "key": old.Key, "tag": "7"})
	os.WriteFile(filepath.Join(s.home, "procs", "host.json"), b, 0o600)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("Host сборки 1 работает", running(k, 1))
	waitChan(t, "старый держатель снят", oldExited)
	gone(t, "прежний Host", old.Pid)
	now, _ := heldOf(s.home, "host")
	if now.Proto != 2 || now.Pid == old.Pid || !alive(now.Pid) || s.n("host_start") != 1 || s.n("host_takeover") != 1 {
		t.Fatalf("после перехода: запись %+v, запусков Host %d, снятий %d", now, s.n("host_start"), s.n("host_takeover"))
	}
	if !s.line("adopt", "с ним не говорю") {
		t.Fatalf("строки о записи прежнего протокола нет: %v", s.lines)
	}
}
