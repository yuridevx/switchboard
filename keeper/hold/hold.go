// Package hold — держатель: держит один процесс, его ввод и вывод и переживает своего хозяина. Договор — protocol/src/wire.ts, его Go — пакет
// keeper/wire. Вход — программа keeper/holder.
//
//	hold --id <id> --owner keeper|host [--cwd <папка>] [--detach-children] [--program имя,версия,путь]… [--lock <файл>] -- <команда>…
//
// Папка флота — из SB_HOME: её ставит Keeper для Host, Host — для держателей своих сессий. О себе держатель пишет запись в procs и одной
// строкой то же — в свой stdout; пока он жив, он держит замок ОС на файле-соседе записи: по замку Keeper узнаёт, жив ли держатель записи.
// Вывод процесса — куски: целая строка с номером с 1. Кусок лежит в буфере, пока хозяин его не подтвердил; новый хозяин получает всё после
// последнего подтверждённого. Ввод — целые строки с номерами, в трубу процесса по порядку. Выход — последняя нумерованная единица: хозяин
// подтвердил её — держатель вышел; хозяина нет дольше ExitWait после выхода процесса — вышел сам. Сигнал ОС — ввод процесса закрыт, выход с os_stop.
package hold

import (
	"bytes"
	"crypto/rand"
	"crypto/subtle"
	"encoding/binary"
	"encoding/hex"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"net"
	"os"
	"os/signal"
	"path"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode/utf8"

	"switchboard/keeper/files"
	"switchboard/keeper/journal"
	"switchboard/keeper/wire"
)

// Version — версия программы держателя в записи о процессе: её ставит сборка программы holder (-ldflags
// "-X switchboard/keeper/hold.Version=…") — отпечаток кода держателя.
var Version = "0"

// ExitWait — сколько держатель ждёт хозяина после выхода процесса.
var ExitWait = wire.WireHoldExitMs * time.Millisecond

// WriteWait — срок записи хозяину и дочитывания начатого кадра.
var WriteWait = wire.WireHoldWriteMs * time.Millisecond

// Probe — точки держателя для стенда: full — буфер вывода полон, труба не читается (seq — последний кусок); take — перед тем как взять
// прочитанный кадр хозяина. В работе пусто.
var Probe = func(point string, seq int64) {}

const (
	keyWait    = wire.WireHoldKeyMs * time.Millisecond
	drainWait  = 5 * time.Second // трубы после выхода процесса: потомок вне дерева держит их открытыми
	signalWait = time.Second     // процесс вышел по SIGTERM: столько ждать своего сигнала — ОС шлёт их всей группе без порядка
	batch      = 64 << 10        // мелкие куски хозяину — одной записью не меньше этого
)

/* ===== Кадры: [тип 1 байт][длина 4 байта, big-endian][данные]; данные с номером — [seq 8][байты] ===== */

// AppendFrame — кадр с номером (seq ≥ 0) или без (seq < 0), дописанный к b.
func AppendFrame(b []byte, t byte, seq int64, data []byte) []byte {
	n := len(data)
	if seq >= 0 {
		n += 8
	}
	b = append(b, t)
	b = binary.BigEndian.AppendUint32(b, uint32(n))
	if seq >= 0 {
		b = binary.BigEndian.AppendUint64(b, uint64(seq))
	}
	return append(b, data...)
}

// WriteFrame — кадр без номера.
func WriteFrame(w io.Writer, t byte, data []byte) error {
	_, err := w.Write(AppendFrame(nil, t, -1, data))
	return err
}

// ReadFrame — кадр целиком; больше предела договора — ошибка.
func ReadFrame(r io.Reader) (byte, []byte, error) {
	var t [1]byte
	if _, err := io.ReadFull(r, t[:]); err != nil {
		return 0, nil, err
	}
	b, err := readBody(r)
	return t[0], b, err
}

var errFrameMax = fmt.Errorf("кадр больше %d байт", wire.WireHoldFrameMax)

func readBody(r io.Reader) ([]byte, error) {
	var h [4]byte
	if _, err := io.ReadFull(r, h[:]); err != nil {
		return nil, err
	}
	n := binary.BigEndian.Uint32(h[:])
	if n > wire.WireHoldFrameMax {
		return nil, errFrameMax
	}
	b := make([]byte, n)
	_, err := io.ReadFull(r, b)
	return b, err
}

// Unit — данные кадра с номером: номер и байты; короче восьми байт — не кадр с номером.
func Unit(data []byte) (seq int64, b []byte, ok bool) {
	if len(data) < 8 {
		return 0, nil, false
	}
	return int64(binary.BigEndian.Uint64(data)), data[8:], true
}

/* ===== Запуск ===== */

type programs []wire.WireProcRecordProgramsItem

func (p *programs) String() string { return "" }

// Set — имя,версия,путь: делится по первым двум запятым, в пути запятые бывают.
func (p *programs) Set(v string) error {
	a := strings.SplitN(v, ",", 3)
	if len(a) != 3 || a[0] == "" || a[1] == "" || a[2] == "" {
		return errors.New("--program имя,версия,путь")
	}
	*p = append(*p, wire.WireProcRecordProgramsItem{Name: a[0], Version: a[1], Path: a[2]})
	return nil
}

type spec struct {
	id, owner, cwd, lock string
	detach               bool
	programs             programs
	cmd                  []string
}

func parse(args []string) (spec, bool) {
	var s spec
	fs := flag.NewFlagSet("hold", flag.ContinueOnError)
	fs.SetOutput(io.Discard)
	fs.StringVar(&s.id, "id", "", "")
	fs.StringVar(&s.owner, "owner", "", "")
	fs.StringVar(&s.cwd, "cwd", "", "")
	fs.StringVar(&s.lock, "lock", "", "")
	fs.BoolVar(&s.detach, "detach-children", false, "")
	fs.Var(&s.programs, "program", "")
	err := fs.Parse(args)
	s.cmd = fs.Args()
	return s, err == nil && files.Name(s.id) && (s.owner == "keeper" || s.owner == "host") && len(s.cmd) > 0
}

// errLocked — замок «один на папку» занят: программа не запущена.
var errLocked = errors.New(wire.WireHoldWordLocked)

// owner — соединение хозяина; next — номер единицы вывода, которую ему слать следующей.
type owner struct {
	net.Conn
	next int64
}

type holder struct {
	spec spec
	dir  string // procs папки флота: запись о процессе и её замок
	rec  wire.WireProcRecord
	j    *journal.Journal
	tree *Tree
	free []func() // отпустить замки, под которыми программа одна

	mu   sync.Mutex
	cond *sync.Cond
	// вывод: units[0] — кусок номер acked+1, последний — last; held — их байты
	units       [][]byte
	acked, last int64
	held        int
	waiting     bool               // читатель вывода стоит: буфер полон
	reads       int                // сколько раз читатель вывода продвинулся
	exit        *wire.WireHoldExit // выход: единица номер last+1
	// ввод: in — номер последней принятой строки; queue — принятое и не дописанное процессу, nil — закрыть ввод
	in      int64
	queue   [][]byte
	queued  int
	owner   *owner
	comings int           // сколько раз приходил хозяин
	done    bool          // хозяин подтвердил выход
	over    chan struct{} // закрыт вместе с done
	// killed — дерево снято держателем; asked — выйти просили: хозяин закрыл ввод или ОС останавливается; ended — процесс вышел
	killed, asked, ended bool
	osSignal             chan struct{} // закрыт: сигнал остановки ОС получен
}

// Run — держатель до выхода; возврат — код выхода программы держателя.
func Run(args []string) int {
	s, ok := parse(args)
	if !ok {
		fmt.Fprintln(os.Stderr, "hold: нужны --id, --owner keeper|host и команда после --; программы — --program имя,версия,путь")
		return 2
	}
	home := os.Getenv("SB_HOME")
	if home == "" {
		fmt.Fprintln(os.Stderr, "hold: нет SB_HOME — папки флота")
		return 1
	}
	h := &holder{spec: s, dir: filepath.Join(home, "procs"),
		j: journal.New(home, os.Getenv("SB_FLEET"), os.Getenv("SB_MACHINE")), over: make(chan struct{}), osSignal: make(chan struct{})}
	h.cond = sync.NewCond(&h.mu)
	if err := h.serve(); err != nil {
		h.line("stop", "hold_failed", "why", err.Error())
		fmt.Fprintln(os.Stderr, "hold: "+err.Error())
		return 1
	}
	return 0
}

// env — окружение программы: у части машины — как у держателя; у сессии — без переменных машины (SB_*). Ими живут Host и держатель, а команда
// сессии, запустившая часть флота для пробы, взяла бы папку и данные живой машины (дев-флот, 22 дек. 2026). SB_DOOR — сессии: дверь посредника с её
// секретом, ею ходит команда sb.
func (h *holder) env() []string {
	if h.spec.owner != "host" {
		return nil
	}
	return slices.DeleteFunc(os.Environ(), func(kv string) bool { return strings.HasPrefix(kv, "SB_") && !strings.HasPrefix(kv, "SB_DOOR=") })
}

// record — строка журнала держателя: чей процесс он держит — id части машины или serial сессии; kind stop — ошибка, иначе заметка.
func (h *holder) record(kind, ev string, kv ...any) []byte {
	level := "info"
	if kind == "stop" {
		level = "error"
	}
	who := "id"
	if h.spec.owner == "host" {
		who = "serial"
	}
	return h.j.Record("holder", level, ev, append(kv, who, h.spec.id)...)
}

func (h *holder) line(kind, ev string, kv ...any) { h.j.Write(h.record(kind, ev, kv...)) }

func (h *holder) serve() error {
	// первым шагом, до строки о себе: держатель уходит из группы ОС того, кто его запустил
	group := os.Getenv(groupEnv)
	if err := Settle(group); err != nil {
		return err
	}
	if h.spec.lock != "" {
		l, err := lockFile(h.spec.lock)
		if err != nil {
			return err
		}
		h.free = append(h.free, func() { l.Close() })
	}
	defer h.unlock()
	me, err := os.Executable()
	if err != nil {
		return err
	}
	// замок записи — до запуска программы и до записи о себе, до самого выхода: имя — с меткой старта, прежний держатель того же id не мешает
	h.rec = wire.WireProcRecord{Id: h.spec.id, Owner: h.spec.owner, Proto: wire.WireHoldProto, Holder: int64(os.Getpid()), Start: time.Now().UnixMilli(), Boot: Boot()}
	if err := os.MkdirAll(h.dir, 0o700); err != nil {
		return err
	}
	run, err := runLock(h.dir, h.rec, RunWait)
	if err != nil {
		return err
	}
	h.free = append(h.free, run)
	mine := filepath.Join(h.dir, wire.WireProcFileLock(h.rec))
	held, err := lockFile(mine)
	if err != nil {
		return err
	}
	defer func() { held.Close(); os.Remove(mine) }() // после уборки записи: файл замка убирается закрытым — открытый Windows не удалит
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		return err
	}
	defer ln.Close()
	key := make([]byte, 32)
	rand.Read(key)
	stdin, inW, err := os.Pipe()
	if err != nil {
		return err
	}
	outR, outW, _ := os.Pipe()
	errR, errW, _ := os.Pipe()
	// группа ОС программы — до запуска: создать её нельзя — программа не запущена
	name := wire.WireProcFileGroup(h.rec)
	if h.rec.Owner == "keeper" {
		name = path.Join(PartsGroup, path.Base(name))
	}
	if h.tree, err = NewTree(group, name, h.spec.detach); err != nil {
		return err
	}
	pid, wait, err := h.tree.Start(Program{Argv: h.spec.cmd, Dir: h.spec.cwd, Env: h.env(), Stdin: stdin, Stdout: outW, Stderr: errW})
	stdin.Close()
	outW.Close()
	errW.Close()
	if err != nil {
		h.tree.End(true)
		return err
	}
	h.rec.Pid, h.rec.Port, h.rec.Key = int64(pid), int64(ln.Addr().(*net.TCPAddr).Port), hex.EncodeToString(key)
	h.rec.Programs = append(programs{{Name: wire.WireProgramNameHolder, Version: Version, Path: me}}, h.spec.programs...)
	// сигнал слушается до строки о себе: кто её прочитал, может его прислать
	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGTERM, os.Interrupt)
	go h.signals(sig)
	b, _ := json.Marshal(h.rec)
	if err := files.Write(filepath.Join(h.dir, wire.WireProcFileRecord(h.rec)), b); err != nil {
		h.tree.End(true)
		return err
	}
	defer removeRecord(h.dir, h.rec)
	// в журнал — имя программы, а не строка запуска: в её аргументах бывает пропуск
	h.line("note", "hold", "pid", pid, "program", filepath.Base(h.spec.cmd[0]))
	os.Stdout.Write(append(b, '\n'))
	os.Stdout.Close()

	go h.writeInput(inW)
	var pipes sync.WaitGroup
	pipes.Add(2)
	go func() { defer pipes.Done(); h.readOut(outR) }()
	lastErr := make(chan string, 1)
	go func() { defer pipes.Done(); lastErr <- h.readErr(errR) }()
	go h.accept(ln)

	code, by := wait()
	h.mu.Lock()
	h.ended = true
	// программа сессии умерла сама: её команды никому не принадлежат — итога их не увидит никто, и рядом встанет новый процесс. У части машины
	// потомки отпущены: держатели сессий её переживают
	died := !h.asked && !h.killed && !h.spec.detach
	whole := h.killed || died
	h.mu.Unlock()
	left := h.tree.End(whole) // процесс вышел — снятое не держит трубы вывода; оставшиеся сосчитаны
	h.unlock()                // замок свободен раньше кадра выхода: следующий запуск не ждёт, пока этот держатель дождётся хозяина
	alone := make(chan struct{})
	go h.lonely(alone)
	go func() {
		h.drain(&pipes, outR, errR)
		x := h.exitOf(code, by, left, <-lastErr)
		h.mu.Lock()
		x.Seq = h.last + 1
		h.exit = &x
		h.cond.Broadcast()
		h.mu.Unlock()
		h.line("note", "held_exit", "code", x.Code, "signal", x.Signal, "left", x.Left, "died", died)
	}()
	select {
	case <-h.over:
	case <-alone:
		h.line("stop", "held_unclaimed", "why", fmt.Sprintf("хозяина нет %v после выхода процесса — держатель вышел, неподтверждённый вывод и выход пропали", ExitWait))
	}
	h.mu.Lock()
	if h.owner != nil {
		h.owner.Close()
	}
	h.mu.Unlock()
	return nil
}

// unlock — программы нет: замки, под которыми она одна, свободны.
func (h *holder) unlock() {
	for _, free := range h.free {
		free()
	}
	h.free = nil
}

// RunWait — сколько ждут замка запуска: уборка чужой записи держит его миг, дольше — под тем же id жива программа.
var RunWait = 2 * time.Second

// runLock — замок запуска id: под ним живёт программа, пишут и убирают запись. Возврат — отпустить: файл уходит вместе с замком. Файл сменился, пока
// его брали, — прежний хозяин уже убрал его, и замок на нём никого не держит: берётся заново. wait — сколько ждать занятого.
func runLock(dir string, r wire.WireProcRecord, wait time.Duration) (func(), error) {
	path := filepath.Join(dir, wire.WireProcFileRun(r))
	for end := time.Now().Add(wait); ; time.Sleep(5 * time.Millisecond) {
		l, err := lockFile(path)
		if err == nil {
			mine, e1 := l.Stat()
			now, e2 := os.Stat(path)
			if e1 == nil && e2 == nil && os.SameFile(mine, now) {
				return func() {
					// Unix убирает файл до того, как отпустить замок; Windows открытый файл не удалит — там после, и только если его не взял другой
					gone := os.Remove(path) == nil
					l.Close()
					if !gone {
						os.Remove(path)
					}
				}, nil
			}
			l.Close()
			err = errLocked
		}
		// любой отказ, а не только «занят»: пока прежний хозяин убирает файл, Windows открыть его не даёт вовсе
		if time.Now().After(end) {
			return nil, err
		}
	}
}

// removeRecord — убрать запись держателя r: только если в файле всё ещё он — под тем же id мог встать новый. Удаление — под замком запуска: новый
// пишет о себе под ним же. Замок занят — новый уже жив, и файл его: ни ждать, ни читать незачем — открытый на чтение файл Windows не даст ему заменить.
func removeRecord(dir string, r wire.WireProcRecord) bool {
	free, err := runLock(dir, r, 0)
	if err != nil {
		return false
	}
	defer free()
	file := filepath.Join(dir, wire.WireProcFileRecord(r))
	var now wire.WireProcRecord
	b, err := os.ReadFile(file)
	return err == nil && json.Unmarshal(b, &now) == nil && now.Holder == r.Holder && now.Start == r.Start && os.Remove(file) == nil
}

// Check — сверка записи: жив ли её держатель. Жив — метка загрузки нынешняя и замок записи занят: его держит сам держатель. Ни pid, ни
// времени создания у ОС не спрашивается, к держателю не подключаются. Иначе держатель мёртв, и запись убирается: под взятым замком — сама
// запись, пока в файле те же holder и start, затем файл замка.
func Check(dir string, r wire.WireProcRecord) bool {
	lock := filepath.Join(dir, wire.WireProcFileLock(r))
	if r.Boot == Boot() {
		l, err := lockFile(lock)
		if err != nil {
			return true
		}
		defer os.Remove(lock) // после Close: открытый файл Windows не удалит
		defer l.Close()
	} else {
		defer os.Remove(lock)
	}
	removeRecord(dir, r)
	return false
}

// Busy — замок записи занят: его держит живой держатель. Файл замка не создаётся заново смыслом и не убирается: свободный замок без
// записи остаётся как есть — так выглядит и держатель, который стартует.
func Busy(lock string) bool {
	l, err := lockFile(lock)
	if err != nil {
		return true
	}
	l.Close()
	return false
}

// Sweep — уборка procs: записи по договору, чьи держатели мертвы. Возврат — убранные записи. Запись другого протокола не трогается: замка
// у неё нет, по ней ничего не доказать. Файл замка без записи не трогается тоже: так выглядит и держатель, который стартует, — он берёт
// замок до записи о себе.
func Sweep(dir string) (gone []wire.WireProcRecord) {
	names, _ := filepath.Glob(filepath.Join(dir, "*.json"))
	for _, name := range names {
		var r wire.WireProcRecord
		if b, err := os.ReadFile(name); err == nil && json.Unmarshal(b, &r) == nil && r.Proto == wire.WireHoldProto && !Check(dir, r) {
			gone = append(gone, r)
		}
	}
	return gone
}

// lonely — процесс вышел, а хозяина нет ExitWait подряд: alone закрыт.
func (h *holder) lonely(alone chan struct{}) {
	for {
		h.mu.Lock()
		for h.owner != nil && !h.done {
			h.cond.Wait()
		}
		n, done := h.comings, h.done
		h.mu.Unlock()
		if done {
			return
		}
		select {
		case <-h.over:
			return
		case <-time.After(ExitWait):
		}
		h.mu.Lock()
		still := h.owner == nil && h.comings == n
		h.mu.Unlock()
		if still {
			close(alone)
			return
		}
	}
}

// drain — дочитать трубы после выхода процесса. Читатель не продвинулся за drainWait и стоит не на полном буфере — трубу держит потомок вне
// дерева: трубы закрыты.
func (h *holder) drain(pipes *sync.WaitGroup, outR, errR *os.File) {
	drained := make(chan struct{})
	go func() { pipes.Wait(); close(drained) }()
	seen := -1
	for {
		select {
		case <-drained:
			return
		case <-time.After(drainWait):
		}
		h.mu.Lock()
		stuck := !h.waiting && h.reads == seen
		seen = h.reads
		h.mu.Unlock()
		if stuck {
			h.line("stop", "held_drain", "why", fmt.Sprintf("труба вывода открыта и через %v после выхода процесса", drainWait))
			outR.Close()
			errR.Close()
			<-drained
			return
		}
	}
}

// exitOf — кадр выхода: код или сигнал программы, сколько процессов осталось в её группе ОС, хвост stderr.
func (h *holder) exitOf(code int, sig string, left int, stderr string) wire.WireHoldExit {
	x := wire.WireHoldExit{Stderr: stderr, Left: int64(left)}
	h.mu.Lock()
	killed := h.killed
	h.mu.Unlock()
	if sig == "" && killed {
		sig = "SIGKILL"
	}
	if sig != "" {
		x.Signal = &sig
	} else {
		c := int64(code)
		x.Code = &c
	}
	if sig == "SIGTERM" {
		select {
		case <-h.osSignal:
		case <-time.After(signalWait):
		}
	}
	select {
	case <-h.osSignal:
		x.OsStop = true
	default:
	}
	return x
}

// signals — сигнал остановки ОС: ввод процесса закрыт, выход отдаётся с os_stop; убивает процесс по-прежнему ОС.
func (h *holder) signals(sig chan os.Signal) {
	var once sync.Once
	for s := range sig {
		once.Do(func() { close(h.osSignal) }) // первым делом: процесс мог получить тот же сигнал и уже выходит
		h.line("note", "hold_signal", "signal", s.String())
		h.mu.Lock()
		h.asked = true
		h.queue = append(h.queue, nil)
		h.cond.Broadcast()
		h.mu.Unlock()
	}
}

// kill — держатель снимает группу ОС процесса целиком; после выхода процесса она уже сосчитана и убрана. Зовётся под мьютексом.
func (h *holder) kill() {
	if !h.ended {
		h.killed = true
		h.tree.Kill()
	}
}

/* ===== Ввод ===== */

// writeInput — принятые строки ввода процессу по порядку; nil — закрыть ввод.
func (h *holder) writeInput(w *os.File) {
	defer w.Close()
	for {
		h.mu.Lock()
		for len(h.queue) == 0 && h.exit == nil {
			h.cond.Wait()
		}
		if len(h.queue) == 0 {
			h.mu.Unlock()
			return
		}
		b := h.queue[0]
		h.queue[0] = nil
		h.queue = h.queue[1:]
		h.mu.Unlock()
		if b == nil {
			return
		}
		_, err := w.Write(b)
		h.mu.Lock()
		h.queued -= len(b)
		h.mu.Unlock()
		if err != nil {
			return
		}
	}
}

/* ===== Вывод ===== */

// readOut — stdout кусками: кусок — целая строка с переводом строки, хвост без него — перед выходом. Строка длиннее предела идёт
// несколькими кусками подряд, все, кроме последнего, — без перевода строки: хозяин склеивает их в строку. Обрезать или отбросить её нельзя —
// сообщение программы потерялось бы (Codex 21 дек.: строка вывода больше 16 МиБ). Вывод части машины — ещё и в журнал, прочитанное одной
// записью: файл на строку держал бы чтение трубы.
func (h *holder) readOut(r *os.File) {
	var rest, log []byte
	flush := func() {
		h.j.Write(log)
		log = nil
	}
	unit := func(b []byte) {
		if h.spec.owner == "keeper" {
			if l := strings.TrimRight(string(b), "\r\n"); l != "" {
				log = append(log, h.record("note", "out", "line", l)...)
			}
		}
		h.put(b, flush)
	}
	const max = wire.WireHoldUnitMax
	buf := make([]byte, 64<<10)
	for {
		n, err := r.Read(buf)
		h.mu.Lock()
		h.reads++
		h.mu.Unlock()
		for data := buf[:n]; len(data) > 0; {
			i := bytes.IndexByte(data, '\n')
			if i < 0 {
				// начало длинной строки уходит кусками предела, не дожидаясь её конца
				for rest = append(rest, data...); len(rest) > max; rest = rest[max:] {
					unit(rest[:max:max])
				}
				break
			}
			b := append(rest, data[:i+1]...)
			rest, data = nil, data[i+1:]
			for ; len(b) > max; b = b[max:] {
				unit(b[:max:max])
			}
			unit(b)
		}
		if err != nil && len(rest) > 0 {
			unit(rest)
		}
		flush()
		if err != nil {
			return
		}
	}
}

// put — кусок в буфер; неподтверждённого больше предела — читатель стоит, труба не читается: процесс ждёт, вывод цел. flush — перед
// ожиданием: строки уже в журнале, даже если хозяина нет.
func (h *holder) put(b []byte, flush func()) {
	h.mu.Lock()
	h.units = append(h.units, b)
	h.held += len(b)
	h.last++
	h.cond.Broadcast()
	for h.held > wire.WireHoldBufferMax {
		if !h.waiting {
			h.waiting = true
			seq := h.last
			h.mu.Unlock()
			flush()
			Probe("full", seq)
			h.mu.Lock()
			continue
		}
		h.cond.Wait()
	}
	h.waiting = false
	h.reads++
	h.mu.Unlock()
}

// readErr — stderr: в журнал по строке; хвост последней строки — в кадр выхода. Строка без перевода длиннее предела идёт в журнал частями.
func (h *holder) readErr(r *os.File) string {
	last := ""
	var rest []byte
	line := func(b []byte) {
		if l := strings.TrimRight(string(b), "\r\n"); l != "" {
			h.line("note", "out", "line", l, "stream", "stderr")
			last = l
		}
	}
	buf := make([]byte, 32<<10)
	for {
		n, err := r.Read(buf)
		for data := buf[:n]; len(data) > 0; {
			i := bytes.IndexByte(data, '\n')
			if i < 0 {
				if rest = append(rest, data...); len(rest) >= wire.WireHoldStderrMax {
					line(rest)
					rest = nil
				}
				break
			}
			line(append(rest, data[:i]...))
			rest, data = nil, data[i+1:]
		}
		if err != nil {
			line(rest)
			return tail(last, wire.WireHoldStderrMax)
		}
	}
}

// tail — конец строки не длиннее max байт, с целого знака.
func tail(s string, max int) string {
	if len(s) <= max {
		return s
	}
	s = s[len(s)-max:]
	for len(s) > 0 && !utf8.RuneStart(s[0]) {
		s = s[1:]
	}
	return s
}

/* ===== Хозяин ===== */

func (h *holder) accept(ln net.Listener) {
	for {
		c, err := ln.Accept()
		if err != nil {
			return
		}
		go h.attach(c)
	}
}

// refuse — отказ словом, соединение закрыто. Закрытие при непрочитанном от хозяина система превращает в обрыв, и слово до него не доходит
// (Windows): запись закрыта, остаток его кадров дочитан за срок, потом закрытие.
func refuse(c net.Conn, word string) {
	c.SetWriteDeadline(time.Now().Add(WriteWait))
	WriteFrame(c, wire.WireHoldFrameRefuse, []byte(word))
	if t, ok := c.(*net.TCPConn); ok && t.CloseWrite() == nil {
		t.SetReadDeadline(time.Now().Add(WriteWait))
		io.Copy(io.Discard, t)
	}
	c.Close()
}

// attach — хозяин: ключ с номером протокола первым кадром за срок, затем приветствие, вывод после подтверждённого и выход; его кадры — ввод,
// подтверждение, закрыть ввод, убить. Между кадрами хозяина срока нет: свободная сессия молчит часами; начатый кадр дочитывается за срок.
// Кадр применяется, только пока соединение — нынешний хозяин.
func (h *holder) attach(nc net.Conn) {
	nc.SetReadDeadline(time.Now().Add(keyWait))
	t, b, err := ReadFrame(nc)
	var k wire.WireHoldKey
	if err != nil || t != wire.WireHoldFrameKey || json.Unmarshal(b, &k) != nil {
		refuse(nc, wire.WireHoldWordBadKey)
		return
	}
	if k.Proto != wire.WireHoldProto {
		refuse(nc, wire.WireHoldWordProto)
		return
	}
	if subtle.ConstantTimeCompare([]byte(k.Key), []byte(h.rec.Key)) != 1 {
		refuse(nc, wire.WireHoldWordBadKey)
		return
	}
	nc.SetReadDeadline(time.Time{})
	c := &owner{Conn: nc}
	h.mu.Lock()
	replaced := h.owner != nil
	if replaced {
		h.owner.Close()
	}
	h.owner, c.next = c, h.acked+1
	h.comings++
	greet, _ := json.Marshal(wire.WireHoldGreet{Proto: wire.WireHoldProto, Pid: h.rec.Pid, Start: h.rec.Start, Acked: h.acked, In: h.in})
	h.cond.Broadcast()
	h.mu.Unlock()
	if replaced {
		h.line("note", "held_replaced")
	}
	h.line("note", "held_attach")
	go h.send(c, AppendFrame(nil, wire.WireHoldFrameGreet, -1, greet))
	word := ""
	for word == "" {
		var one [1]byte
		if _, err = io.ReadFull(nc, one[:]); err != nil {
			break
		}
		nc.SetReadDeadline(time.Now().Add(WriteWait))
		b, err = readBody(nc)
		nc.SetReadDeadline(time.Time{})
		if err == errFrameMax {
			word = wire.WireHoldWordTooLarge
		}
		if err != nil {
			break // кадр, оборванный посреди, отброшен
		}
		Probe("take", 0)
		word = h.take(c, one[0], b)
	}
	if word != "" {
		h.leave(c, "отказ: "+word) // до отказа: писатель соединения его больше не трогает и не закроет раньше слова
		refuse(nc, word)
		return
	}
	h.drop(c, "чтение: "+err.Error())
}

// take — кадр хозяина; возврат — слово отказа.
func (h *holder) take(c *owner, t byte, b []byte) string {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.owner != c {
		return "" // кадр вытесненного хозяина не применяется
	}
	switch t {
	case wire.WireHoldFrameInput:
		seq, line, ok := Unit(b)
		if !ok || seq != h.in+1 {
			return wire.WireHoldWordBadSeq
		}
		if h.queued+len(line) > wire.WireHoldInputMax {
			return wire.WireHoldWordInputFull
		}
		h.in = seq
		if len(line) > 0 {
			h.queue = append(h.queue, line)
			h.queued += len(line)
		}
	case wire.WireHoldFrameAck:
		seq, _, ok := Unit(b)
		if !ok || seq >= c.next { // подтверждать можно только полученное этим соединением
			return wire.WireHoldWordBadSeq
		}
		n := int(min(seq, h.last) - h.acked)
		for i := 0; i < n; i++ {
			h.held -= len(h.units[i])
			h.units[i] = nil
		}
		if n > 0 {
			h.units, h.acked = h.units[n:], h.acked+int64(n)
		}
		if h.exit != nil && seq == h.exit.Seq && !h.done {
			h.done = true
			close(h.over)
		}
	case wire.WireHoldFrameClose:
		h.asked = true
		h.queue = append(h.queue, nil)
	case wire.WireHoldFrameKill:
		h.kill()
	}
	h.cond.Broadcast()
	return ""
}

// drop — соединение больше не хозяин. Место свободно раньше закрытия: на закрытом споткнётся и второй — читатель или писатель, — а причину
// называет первый.
func (h *holder) drop(c *owner, why string) {
	h.leave(c, why)
	c.Close()
}

// leave — место хозяина свободно, соединение не тронуто. Почему — в журнал: глазами хозяина любой конец соединения одинаков.
func (h *holder) leave(c *owner, why string) {
	h.mu.Lock()
	was := h.owner == c
	if was {
		h.owner = nil
		h.cond.Broadcast()
	}
	h.mu.Unlock()
	if was {
		h.line("note", "held_left", "why", why)
	}
}

// send — писатель соединения: приветствие, куски по порядку с первого неподтверждённого на момент приветствия, за ними выход. Каждая запись
// — за срок; не ушла — соединение закрыто, куски остаются в буфере до подтверждения и уйдут следующему хозяину.
func (h *holder) send(c *owner, b []byte) {
	for {
		h.mu.Lock()
		for len(b) == 0 && h.owner == c && c.next > h.last && (h.exit == nil || c.next != h.exit.Seq) {
			h.cond.Wait()
		}
		if h.owner != c {
			h.mu.Unlock()
			return
		}
		for ; c.next <= h.last && len(b) < batch; c.next++ {
			b = AppendFrame(b, wire.WireHoldFrameOutput, c.next, h.units[c.next-h.acked-1])
		}
		if h.exit != nil && c.next == h.exit.Seq && len(b) < batch {
			x, _ := json.Marshal(h.exit)
			b = AppendFrame(b, wire.WireHoldFrameExit, -1, x)
			c.next++
		}
		h.mu.Unlock()
		c.SetWriteDeadline(time.Now().Add(WriteWait))
		if _, err := c.Write(b); err != nil {
			h.drop(c, "запись: "+err.Error())
			return
		}
		b = nil
	}
}
