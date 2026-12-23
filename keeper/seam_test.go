package main

// Шов: всё, что тесты и стенд берут из кода мимо входов — процесса, кадров, файлов. Новая реализация части пишет заново этот файл, а
// остальные тесты проходит как есть; тесты внутренностей — файлы inner_*, они уходят со старым кодом. В рабочую программу шов не собирается.
//
// Что новый код обязан дать шву — моменты, которых снаружи не поймать:
//
//	точка full — держатель перестал читать трубу: буфер вывода полон. Без неё слеп TestHolderStopsReadingWhenBufferFull.
//	точка take — кадр хозяина прочитан и ещё не применён. Без неё слеп TestEvictedOwnerFrameNotApplied.
//	swapOSGone — ОС не отвечает, вышел ли процесс. Без него слепы TestSilentOSIsRefusedWithItsWord и TestLeavingHolderIsAwaitedNotFailed.
//	setOwnerWait — предел ожидания хозяина после выхода процесса: TestHolderLeavesWhenOwnerNeverComes, остальным — «ждать долго».
//	tuning — пределы stop, planWait, ping, download, ready, check: их проверяют тесты, каждый — свой; self — какой файл Keeper считает своим,
//	group — его группа ОС; pauseFirst, pauseMax и holderWait — только скорость стенда.
//	tap — строки журнала сразу по записи: на них стоят ожидания стенда.
import (
	"bufio"
	"encoding/json"
	"io"
	"os"
	"time"

	"switchboard/keeper/hold"
)

/* ===== Keeper в процессе теста: короткие пределы ===== */

// tuning — пределы стенда; ноль — как в работе. tap — строки журнала keeper стенду, в порядке записи: стенд ждёт строку, а не читает файл.
type tuning struct {
	stop, planWait, ping, pauseFirst, pauseMax, download, holderWait, ready, check time.Duration
	self                                                                           func() (string, error)
	group                                                                          string
	tap                                                                            func([]byte)
}

// keeperHandle — запущенный keeper.
type keeperHandle interface {
	Stop()
	Done() <-chan struct{}
	StateJSON() []byte
}

func (k *Keeper) StateJSON() []byte { b, _ := json.Marshal(k.State()); return b }

// bootKeeper — keeper на папке home: тот же старт, что у службы.
func bootKeeper(home string, t tuning) (keeperHandle, error) {
	k, err := newKeeper(home, Options{Stop: t.stop, PlanWait: t.planWait, Ping: t.ping, PauseFirst: t.pauseFirst,
		PauseMax: t.pauseMax, Download: t.download, HolderWait: t.holderWait, Ready: t.ready, Check: t.check, Self: t.self, Group: t.group})
	if err != nil {
		return nil, err
	}
	k.j.Tap = t.tap
	k.Run()
	return k, nil
}

// swapOSGone — рычаг «ОС не отвечает, вышел ли процесс»: вопрос Keeper отвечает f, ей дан настоящий ответ; возврат — вернуть как было.
func swapOSGone(f func(real func(int, time.Duration) (bool, error)) func(int, time.Duration) (bool, error)) (restore func()) {
	was := osGone
	osGone = f(was)
	return func() { osGone = was }
}

// keeperGroup — группа ОС этого процесса, как её называет Keeper; ОС их не ведёт — пусто.
func keeperGroup() string { return ownGroup() }

/* ===== Установка и снятие: служба ОС подставная ===== */

// osServiceSeam — служба ОС глазами установки: проверка до приёма приглашения, регистрация, снятие.
type osServiceSeam = service

func installWith(args []string, fleet string, in *bufio.Reader, svc func(fleet string) osServiceSeam) error {
	return install(args, fleet, in, svc)
}
func uninstallWith(fleet string, svc osServiceSeam, out io.Writer) error {
	return uninstall(fleet, svc, out)
}

// realService — настоящая служба ОС этого флота.
func realService(fleet string) osServiceSeam { return osService(fleet) }

/* ===== Держатель ===== */

// runHolder — программа держателя в этом процессе; возврат — код её выхода.
func runHolder(args []string) int { return hold.Run(args) }

// setOwnerWait — предел ожидания хозяина в процессе держателя.
func setOwnerWait(d time.Duration) { hold.ExitWait = d }

// setWriteWait — срок записи хозяину в процессе держателя стенда.
func setWriteWait(d time.Duration) { hold.WriteWait = d }

// setProbe — точки, в которых держатель этого процесса говорит стенду и ждёт его: full и take.
func setProbe(f func(point string, seq int64)) { hold.Probe = f }

// leaveGroup — процесс уходит из группы ОС родителя, как держатель сессии.
func leaveGroup() { hold.Settle(os.Getenv("SB_CGROUP")) }

// bootMark — метка нынешней загрузки ОС, как её пишет держатель.
func bootMark() string { return hold.Boot() }

// waitPid — событие ОС «процесс вышел» за срок d: на macOS стенд ждёт им чужие процессы.
func waitPid(pid int, d time.Duration) (gone bool, err error) { return hold.WaitGone(pid, d) }

// lockBusy — замок записи о процессе занят: держатель жив.
func lockBusy(path string) bool { return hold.Busy(path) }

// Кадры протокола держателя: буква, длина, у кадра с номером — ещё номер. Байты сверены с эталоном договора (hold/frames_test.go).
func putUnit(w io.Writer, t byte, seq int64, data []byte) error {
	_, err := w.Write(hold.AppendFrame(nil, t, seq, data))
	return err
}
func writeFrame(w io.Writer, t byte, data []byte) error    { return hold.WriteFrame(w, t, data) }
func readFrame(r io.Reader) (byte, []byte, error)          { return hold.ReadFrame(r) }
func frameUnit(b []byte) (seq int64, data []byte, ok bool) { return hold.Unit(b) }
