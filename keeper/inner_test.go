package main

// Тесты внутренностей Keeper: зовут функции и типы нынешнего кода, а не его входы. Новая реализация части их не проходит и не обязана —
// файлы inner_* удаляются вместе с кодом, который они держат. Свойство, которое видно снаружи, закрыто тестами остальных файлов.
import (
	"encoding/json"
	"net"
	"os"
	"reflect"
	"testing"
	"time"

	"switchboard/keeper/wire"
)

// План Keeper — форма договора: каждый образец Plan из эталонов договора разбирается типом плана Keeper и пишется обратно без потери
// полей. Поле, добавленное в договор, доходит до Keeper порождённым типом, а не рукописной копией.
func TestPlanIsWirePlan(t *testing.T) {
	b, err := os.ReadFile("../protocol/golden/wire.json")
	if err != nil {
		t.Fatal(err)
	}
	var golden struct {
		Structs struct{ Plan []json.RawMessage } `json:"structs"`
	}
	if err := json.Unmarshal(b, &golden); err != nil || len(golden.Structs.Plan) == 0 {
		t.Fatalf("в эталонах договора нет образцов Plan: %v", err)
	}
	for _, sample := range golden.Structs.Plan {
		var p plan
		if err := json.Unmarshal(sample, &p); err != nil {
			t.Fatalf("%s: %v", sample, err)
		}
		back, _ := json.Marshal(p)
		var want, got any
		json.Unmarshal(sample, &want)
		json.Unmarshal(back, &got)
		if !reflect.DeepEqual(want, got) {
			t.Errorf("было %s, стало %s", sample, back)
		}
	}
}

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
				readFrame(conn)
				greet, _ := json.Marshal(map[string]any{"proto": 2, "pid": rec.Pid, "start": rec.Start, "acked": c.Second.Greet.Acked, "in": 0})
				writeFrame(conn, 'h', greet)
				for _, seq := range c.Second.Sent {
					putUnit(conn, wire.WireHoldFrameOutput, seq, []byte(g.Crash.Units[seq-1].Text))
				}
				if c.Second.Exit != 0 {
					x, _ := json.Marshal(map[string]any{"seq": c.Second.Exit, "code": 0, "signal": nil, "stderr": "", "left": 0})
					writeFrame(conn, 'x', x)
				}
				var got []int64
				for len(got) == 0 || got[len(got)-1] != c.Second.Ack {
					typ, b, err := readFrame(conn)
					if err != nil {
						break
					}
					if typ == 'r' {
						seq, _, _ := frameUnit(b)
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

// Вывод дочитан и срок ожидания вышел разом — запуск назван дочитанным: строка журнала не говорит о потерянном хвосте, которого нет.
func TestOutDrainedPrefersDrainedWhenBothReady(t *testing.T) {
	drained, cut, limit := make(chan struct{}), make(chan struct{}), make(chan time.Time)
	close(drained)
	close(cut)
	close(limit)
	for i := range 200 {
		if !outDrained(drained, cut, limit) {
			t.Fatalf("проход %d: вывод дочитан, а назван недочитанным", i)
		}
	}
	if outDrained(make(chan struct{}), cut, nil) || outDrained(make(chan struct{}), nil, limit) {
		t.Fatal("вывод не дочитан, а назван дочитанным")
	}
}

// Срок дочитки вывода заводится после конца оболочки: конец на Windows сам ждёт до outDrain, и срок, заведённый до него, вышел бы раньше
// дочитки. Вывод дочитан за срок — запуск не назван ждущим вывода; не дочитан, а держать его некому — назван и ждёт до снятия.
func TestOutEndStartsLimitAfterEnd(t *testing.T) {
	ended, waits := false, 0
	end := func(free bool) func() bool { return func() bool { ended = true; return free } }
	limit := func() <-chan time.Time {
		if !ended {
			t.Fatal("срок дочитки заведён до конца оболочки")
		}
		return nil // срок не выходит: ожидание кончает только сам вывод
	}
	wait := func() { waits++ }
	drained, cut, late := make(chan struct{}), make(chan struct{}), make(chan time.Time)
	close(drained)
	close(cut)
	close(late)
	if !outEnd(end(true), limit, drained, nil, wait) || waits != 0 {
		t.Fatalf("вывод дочитан за срок: строк ожидания %d", waits)
	}
	ended = false
	expired := func() <-chan time.Time { limit(); return late }
	if outEnd(end(true), expired, make(chan struct{}), cut, wait) || waits != 1 {
		t.Fatalf("вывод не дочитан, держать некому: строк ожидания %d", waits)
	}
	if outEnd(end(false), expired, make(chan struct{}), nil, wait) || waits != 1 {
		t.Fatalf("вывод держат фоновые дети: строк ожидания %d", waits)
	}
}
