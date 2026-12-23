package main

// Эталоны держателя по договору v2 на настоящих процессах: сценарии protocol/golden/wire.json (обрыв хозяина, обрыв кадра ввода, номер ввода),
// пределы, отказы словом, запись о процессе, замок.
import (
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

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
				writeFrame(first.c, 'c', nil)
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
				writeFrame(second.c, 'c', nil)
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
	writeFrame(second.c, 'c', nil)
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
	writeFrame(second.c, 'k', nil)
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
	writeFrame(first.c, 'k', nil)
	f.b.until(t, "держатель прочитал кадр прежнего хозяина", func() bool { return f.saidWith("take ") })
	second, _ := attachHeld(t, h)
	defer second.c.Close()
	release()
	second.input("жив\n")
	writeFrame(second.c, 'c', nil)
	out, exit := second.read("")
	if exit == nil || exit.Signal != nil || exit.Code == nil || *exit.Code != 0 || out != "жив\n" {
		t.Fatalf("«убей» вытесненного хозяина применён: выход %+v, вывод %q", exit, out)
	}
}

// Кусок, запись которого прежнему хозяину не удалась (он вытеснен посреди записи), приходит новому хозяину на своём месте — раньше следующего.
// Прежний хозяин взял заголовок первого куска и дальше не читает: 30 МиБ двух кусков в буферы соединения не помещаются, запись стоит.
func TestUnitOfFailedWriteGoesToNextOwnerInOrder(t *testing.T) {
	h, _, _ := catHolder(t)
	first, _ := attachHeld(t, h)
	one, two := strings.Repeat("1", 15<<20)+"\n", strings.Repeat("2", 15<<20)+"\n"
	first.input(one)
	first.input(two)
	if _, err := io.ReadFull(first.c, make([]byte, 5)); err != nil {
		t.Fatalf("первый кусок прежнему хозяину не пошёл: %v", err)
	}
	second, greet := attachHeld(t, h)
	defer second.c.Close()
	second.input("три\n")
	out, _ := second.read("три\n")
	if greet.Acked != 0 || out != one+two+"три\n" || !reflect.DeepEqual(second.seqs, []int64{1, 2, 3}) {
		t.Fatalf("новому хозяину: приветствие %+v, вывод %d байт номерами %v", greet, len(out), second.seqs)
	}
}

// Почему хозяина больше нет — строка журнала: он ушёл сам, ему отказано, запись ему не ушла за срок; вытесненного называет held_replaced.
// чьё: факт — прод, 22 дек. 2026: держатель закрыл соединение живого Host, и по журналу причину было не узнать.
func TestHolderSaysWhyOwnerLeft(t *testing.T) {
	home := t.TempDir()
	t.Cleanup(func() { killHolders(home) })
	h, _ := holdApp(t, home, sessID, "host", "KEEPER_TEST_APP=cat", "KEEPER_TEST_WRITE_WAIT=50ms", "KEEPER_TEST_SAID=http://127.0.0.1:1/said")
	// причина записана раньше, чем соединение закрыто: конец соединения у хозяина — сигнал, что строка уже есть
	o, _ := attachHeld(t, h)
	o.c.(*net.TCPConn).CloseWrite()
	io.Copy(io.Discard, o.c)
	o, _ = attachHeld(t, h)
	putUnit(o.c, wire.WireHoldFrameInput, 2, []byte("мимо\n"))
	refused(t, o.c)
	// хозяин не читает: 30 МиБ в буферы соединения не помещаются, запись стоит до срока. Строки мелкие: тот же срок и у чтения начатого кадра,
	// большой кадр на медленной машине за него не дошёл бы
	o, _ = attachHeld(t, h)
	defer o.c.Close()
	line := strings.Repeat("1", 64<<10-1) + "\n"
	for range 30 << 20 / len(line) {
		o.input(line)
	}
	for putUnit(o.c, wire.WireHoldFrameAck, 0, nil) == nil {
	}
	var got []string
	for _, r := range records(home) {
		if r["msg"] == "held_left" {
			got = append(got, fmt.Sprint(r["why"]))
		}
	}
	if len(got) != 3 || !strings.HasPrefix(got[0], "чтение: ") || got[1] != "отказ: bad_seq" || !strings.HasPrefix(got[2], "запись: ") || !strings.Contains(got[2], "timeout") {
		t.Fatalf("причины ухода хозяина: %q", got)
	}
}

// Хвост без перевода строки перед выходом — кусок; строка длиннее предела идёт кусками не длиннее предела, склейка — та же строка байт
// в байт; процесс живёт и выходит сам (Codex 21 дек.: сессию сняли за строку вывода больше 16 МиБ).
func TestTailUnitAndTooLargeLine(t *testing.T) {
	home := t.TempDir()
	t.Cleanup(func() { killHolders(home) })
	h, _ := holdApp(t, home, sessID, "host", "KEEPER_TEST_APP=tail")
	o, _ := attachHeld(t, h)
	writeFrame(o.c, 'c', nil)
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
	writeFrame(o.c, 'c', nil)
	out, exit = o.read("")
	if exit == nil || exit.Code == nil || *exit.Code != 0 || exit.Signal != nil || out != "" {
		t.Fatalf("после длинной строки процесс вышел не сам: выход %+v, вывод %q", exit, out)
	}
}

// Под тем же номером сессии встал новый держатель, пока прежний уходит: прежний свою запись не находит и запись нового не трогает.
func TestLeavingHolderKeepsRecordOfNewOne(t *testing.T) {
	home := t.TempDir()
	t.Cleanup(func() { killHolders(home) })
	old, exited := holdApp(t, home, sessID, "host", "KEEPER_TEST_APP=quit", "KEEPER_TEST_OWNER_WAIT=1h")
	o, _ := attachHeld(t, old)
	o.quiet = true // выход получен, но не подтверждён: прежний держатель ещё здесь
	_, exit := o.read("")
	if exit == nil {
		t.Fatal("нет кадра выхода")
	}
	now, _ := holdApp(t, home, sessID, "host")
	o.ack(exit.Seq)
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
	if !lockBusy(filepath.Join(procs, wire.WireProcFileLock(recordOf(t, home, sessID)))) {
		t.Fatal("замок записи нового держателя свободен: по нему он мёртв")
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
// убит без уборки — запись осталась, а замок свободен. Такую запись убирает Keeper: TestSweepRemovesDeadRecordsOnly.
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
	if _, ok := heldOf(home, sessID); !lockBusy(lock) || !ok {
		t.Fatalf("держатель жив, а замок его записи свободен или записи нет (есть: %v)", ok)
	}
	killPid(h.Holder)
	waitChan(t, "держатель снят", exited)
	gone(t, "держатель", h.Holder)
	if _, ok := heldOf(home, sessID); !ok {
		t.Fatal("убитый держатель убрал свою запись: проверять нечего")
	}
	if lockBusy(lock) {
		t.Fatal("держатель убит, а замок его записи занят")
	}
}

// Уборка procs на старте Keeper: запись прежней загрузки убрана с её замком; запись живого держателя, запись прежнего протокола и файл замка без записи
// (так выглядит стартующий держатель) — на месте.
func TestSweepRemovesDeadRecordsOnly(t *testing.T) {
	s := newStand(t)
	home := s.home
	procs := filepath.Join(home, "procs")
	holdApp(t, home, sessID, "host", "KEEPER_TEST_OWNER_WAIT=1h")
	live := recordOf(t, home, sessID)
	stale := wire.WireProcRecord{Id: "s-00000000-0000-4000-8000-000000000002", Owner: "host", Proto: wire.WireHoldProto, Holder: int64(deadPid(t)), Pid: int64(deadPid(t)), Start: 1796300000000, Boot: "прежняя загрузка", Port: 1, Key: "6b6579"}
	write := func(name string, v any) string { return fakeRecord(t, home, name, v) }
	staleFile := write(wire.WireProcFileRecord(stale), stale)
	staleLock := write(wire.WireProcFileLock(stale), nil)
	orphan := write(wire.WireProcFileLock(wire.WireProcRecord{Id: "s-00000000-0000-4000-8000-000000000003", Start: 7}), nil)
	old := write("site@laptop.json", map[string]any{"id": "site@laptop", "owner": "host", "pid": deadPid(t), "port": 2, "key": "6b6579"})
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("старт с уборкой позади: Host сборки 1 работает", running(k, 1))
	if s.n("proc_swept") != 1 || s.n("proc_swept", "id", stale.Id) != 1 {
		t.Fatalf("убрано записей %d — ждали одну, прежней загрузки: %s", s.n("proc_swept"), journalText(home))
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
	killPid(was.Holder)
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

// Запись о живом держателе пропала с диска: второй с тем же id не встаёт — слово locked, программа не запущена, живой цел. Программа первого
// вышла — место свободно раньше её кадра выхода, и записью владеет новый. чьё: тикет pmx6r0757-w1145 — рядом с живым вставал второй процесс.
func TestSecondHolderDoesNotStartNextToOneWithoutRecord(t *testing.T) {
	home := t.TempDir()
	t.Cleanup(func() { killHolders(home) })
	first, firstExited := holdApp(t, home, sessID, "host", "KEEPER_TEST_OWNER_WAIT=1h")
	if err := os.Remove(filepath.Join(home, "procs", sessID+".json")); err != nil {
		t.Fatal(err)
	}
	second, exited, said := holdWith(t, home, []string{"--id", sessID, "--owner", "host"})
	waitChan(t, "второй держатель вышел", exited)
	if _, ok := heldOf(home, sessID); second.Port != 0 || ok || !strings.Contains(said(), "locked") || !alive(first.Pid) {
		t.Fatalf("второй держатель рядом с живым: запись %+v, слова %q, первый жив: %v", second, said(), alive(first.Pid))
	}
	o, _ := attachHeld(t, first)
	o.quiet = true
	writeFrame(o.c, 'c', nil)
	_, exit := o.read("")
	if exit == nil {
		t.Fatal("нет кадра выхода")
	}
	third, _, said := holdWith(t, home, []string{"--id", sessID, "--owner", "host"})
	if rec := recordOf(t, home, sessID); third.Port == 0 || rec.Holder != third.Holder {
		t.Fatalf("после выхода программы первого место занято: %s", said())
	}
	// записи о первом давно нет — уборка стенда его не найдёт
	o.ack(exit.Seq)
	waitChan(t, "первый держатель вышел", firstExited)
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
	writeFrame(o.c, 'c', nil)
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

// Перезапуск Keeper до и после подтверждения: Host не перезапускается, курсор — из parts.json. После подтверждения — курсор и держатель
// сходятся; новый кусок без хозяина — берётся, и к подтверждению он уже в parts.json.
func TestKeeperRestartKeepsHostAndCursor(t *testing.T) {
	s := newStand(t)
	release := s.f.gate("more")
	s.f.setPlan(s.f.hostPlan(1, "more", nil))
	k := s.start()
	s.until("Host сборки 1 работает", running(k, 1))
	h, _ := heldOf(s.home, "host")
	k.Stop()
	s.confirm(h, 1)
	// после подтверждения: новый Keeper продолжает с курсора
	k = s.start()
	s.until("новый Keeper подключился к держателю Host", func() bool { return s.n("adopt") == 1 })
	if p := partsOf(s.home)["host"]; p.Seen != 1 || s.n("adopt", "seen", 1, "acked", 1) != 1 || !running(k, 1)() {
		t.Fatalf("подключение после подтверждения: курсор %+v и подтверждённое не сошлись: %v", p, s.lines)
	}
	k.Stop()
	// до обработки: кусок 2 появился без хозяина — новый Keeper берёт его и подтверждает
	w := s.tapHolder("host")
	pass := w.holdAcks()
	release()
	k = s.start()
	s.until("Keeper подтвердил кусок 2", func() bool { return w.acked(2) })
	if p := partsOf(s.home)["host"]; p.Seen != 2 {
		t.Fatalf("курсор в parts.json к подтверждению куска 2: %+v", p)
	}
	pass()
	k.Stop()
	if now, _ := heldOf(s.home, "host"); now.Pid != h.Pid || !alive(h.Pid) || s.n("host_start") != 1 {
		t.Fatalf("Host перезапущен: был pid %d, стал %d, запусков %d", h.Pid, now.Pid, s.n("host_start"))
	}
}

// confirm — держатель после остановки Keeper: вывод до куска seq подтверждён — Keeper мог остановиться между курсором и подтверждением.
func (s *stand) confirm(h heldFile, seq int64) {
	s.t.Helper()
	o, greet := attachHeld(s.t, h)
	o.quiet = true
	for o.got < seq {
		o.read("\n")
	}
	if greet.Acked < seq {
		o.ack(seq)
	}
	o.settle()
	o.c.Close()
}

// Курсор сохранён, а подтверждение не ушло (Keeper упал между ними): кусок приходит новому Keeper снова, курсор тот же, держатель получает
// подтверждение; Host не перезапускается.
func TestKeeperCrashBetweenSaveAndAck(t *testing.T) {
	s := newStand(t)
	release := s.f.gate("more")
	s.f.setPlan(s.f.hostPlan(1, "more", nil))
	k := s.start()
	s.until("Host сборки 1 работает", running(k, 1))
	h, _ := heldOf(s.home, "host")
	k.Stop()
	s.confirm(h, 1)
	release()
	// кусок 2 лежит у держателя неподтверждённым; прежний Keeper «успел» записать курсор
	o, _ := attachHeld(t, h)
	o.quiet = true
	o.read("host more")
	o.c.Close()
	s.savedParts(func(parts map[string]map[string]any) { parts["host"]["seen"] = 2 })
	w := s.tapHolder("host")
	k = s.start()
	s.until("новый Keeper подключился к держателю Host", func() bool { return s.n("adopt") == 1 })
	if s.n("adopt", "seen", 2, "acked", 1) != 1 || !running(k, 1)() {
		t.Fatalf("подключение: ждали курсор 2 при подтверждённом 1: %v", s.lines)
	}
	s.until("держатель получил подтверждение куска 2", func() bool { return w.acked(2) })
	if p := partsOf(s.home)["host"]; p.Seen != 2 {
		t.Fatalf("курсор в parts.json: %+v", p)
	}
	k.Stop()
	if now, _ := heldOf(s.home, "host"); now.Pid != h.Pid || !alive(h.Pid) || s.n("host_start") != 1 {
		t.Fatalf("Host перезапущен: был pid %d, стал %d, запусков %d", h.Pid, now.Pid, s.n("host_start"))
	}
}

// Окружение программы: сессии переменные машины (SB_*) не достаются, остальное — как у держателя; части машины — достаются: ими она живёт.
// чьё: факт — дев-флот, 22 дек. 2026: программа флота, запущенная сессией для пробы, взяла папку живой машины и записала туда свой файл.
func TestSessionEnvHasNoMachineVars(t *testing.T) {
	for owner, want := range map[string]bool{"host": false, "keeper": true} {
		home := t.TempDir()
		t.Cleanup(func() { killHolders(home) })
		file := filepath.Join(home, "env.txt")
		_, exited, said := holdWith(t, home, []string{"--id", sessID, "--owner", owner}, "KEEPER_TEST_APP=env", "KEEPER_TEST_ENV="+file, "KEEPER_TEST_OWNER_WAIT=1ms", "SB_DATA="+home)
		<-exited
		b, err := os.ReadFile(file)
		if err != nil {
			t.Fatalf("%s: программа окружения не записала: %v; держатель: %s", owner, err, said())
		}
		names := strings.Split(string(b), "\n")
		for _, name := range []string{"SB_HOME", "SB_FLEET", "SB_MACHINE", "SB_DATA"} {
			if slices.Contains(names, name) != want {
				t.Errorf("%s: переменная %s у программы — %v, должно быть %v", owner, name, !want, want)
			}
		}
		if !slices.Contains(names, "KEEPER_TEST_ENV") {
			t.Errorf("%s: своё окружение до программы не дошло", owner)
		}
	}
}

// napConn — соединение с держателем у вставшего Keeper: первое чтение начинается, когда его срок уже вышел, а ответ в сокете лежит.
type napConn struct {
	net.Conn
	once sync.Once
	till time.Time
}

func (c *napConn) SetDeadline(t time.Time) error     { c.till = t; return c.Conn.SetDeadline(t) }
func (c *napConn) SetReadDeadline(t time.Time) error { c.till = t; return c.Conn.SetReadDeadline(t) }
func (c *napConn) Read(b []byte) (int, error) {
	c.once.Do(func() { time.Sleep(time.Until(c.till) + time.Millisecond) })
	return c.Conn.Read(b)
}

// Источник: опыт w838, 23 дек. 2026 — Keeper, вставший на 11 и на 20 секунд при подхвате, живых Host и посредника не принял: без присмотра
// остались оба, и новая сборка на машину не вставала.
func TestKeeperStalledAtAdoptTakesParts(t *testing.T) {
	s := newStand(t)
	ln, port := freePort(t)
	ln.Close()
	s.f.setPlan(proxyPlan(s.f, 1, 1, port))
	k := s.start()
	s.until("Host и посредник готовы", func() bool { return s.n("host_ready") == 1 && s.n("proxy_ready") == 1 })
	h, _ := heldOf(s.home, "host")
	p, _ := heldOf(s.home, "proxy")
	k.Stop()
	dial := dialHold
	dialHold = func(port int64) (net.Conn, error) {
		c, err := dial(port)
		return &napConn{Conn: c}, err
	}
	t.Cleanup(func() { dialHold = dial })
	k = s.start()
	s.until("подхват кончен", func() bool { return s.n("adopt") == 2 })
	if s.n("adopt", "name", "host", "level", "info") != 1 || s.n("adopt", "name", "proxy", "level", "info") != 1 {
		t.Fatalf("вставший Keeper живых частей не принял: %v", s.lines)
	}
	s.until("части в состоянии Keeper", running(k, 1))
	if s.n("host_start") != 1 || s.n("proxy_start") != 1 || !alive(h.Pid) || !alive(p.Pid) {
		t.Fatal("рядом с живой частью запущена вторая")
	}
}
