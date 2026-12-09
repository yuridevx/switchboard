package main

// Скрипты на машине: запуск, ожидание, снятие и сведения — запросы shell.run, shell.wait, shell.kill, shell.info по соединению с флотом.
// Формы запроса и ответа — договор (пакет wire). Скрипт — файл в своей новой папке запуска; вывод — файлы out, stdout и stderr по мере
// прихода: конец запуска — выход оболочки, а не закрытие потоков у её фоновых детей. Файлы, которые скрипт кладёт в папку $SB_OUT,
// возвращаются в ответе. Запуск живёт не дольше runLife, итог хранится runTTL. Сессия пустила запуск и не дождалась — о конце ей уходит
// сообщение запросом notice. Остановка Keeper и подмена его файла гасят идущие запуски: под держателей они не кладутся.
import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"switchboard/keeper/hold"
	"switchboard/keeper/wire"
)

const (
	runTTL      = 24 * time.Hour                        // сутки от конца запуска итог хранится
	runLife     = wire.WireRunLifeMs * time.Millisecond // предел жизни запуска: число договора
	outMax      = 200_000                               // сколько знаков вывода уходит в ответ: хвост
	fileMax     = 256 << 10                             // файл из $SB_OUT идёт в ответ целиком, если он не больше; больший — только имя и размер
	filesMax    = 2 << 20                               // всего файлов в ответе
	versionWait = 5 * time.Second                       // оболочка молчит на вопрос о версии: она всё равно есть
)

// outDrain — сколько после выхода оболочки ждём остаток вывода, когда его потоки держит кто-то ещё — фоновые дети скрипта. Никто не держит —
// срока нет: конец запуска ждёт, пока Keeper дочитает вывод и закроет его файлы.
const outDrain = 300 * time.Millisecond

// Состояния запуска: killed — снят запросом или остановкой Keeper; timeout — вышел предел запроса; stopped — вышел предел жизни запуска.
const (
	runRunning = "running"
	runDone    = "done"
	runFailed  = "failed"
	runKilled  = "killed"
	runTimeout = "timeout"
	runStopped = "stopped"
)

var shellNames = []string{"bash", "pwsh", "powershell", "node"}

const onWindows = runtime.GOOS == "windows"

// PowerShell 5.1 читает файл без BOM в кодировке системы и пишет вывод в ней же.
const psUTF8 = "\ufeff[Console]::OutputEncoding = $OutputEncoding = New-Object System.Text.UTF8Encoding $false\n"

var psArgs = []string{"-NoProfile", "-NonInteractive"}

// script — один запуск. Поля после mu — под мьютексом скриптов.
type script struct {
	id, dir, owner string // owner — сессия, которой сказать о конце запуска, если она его не дождалась
	started        int64
	p              *proc
	over           chan struct{} // закрыт: запуск кончен
	drained        chan struct{} // закрыт: вывод дочитан, файлы вывода закрыты
	cut            chan struct{} // закрыт: запуск снимается
	pipes          []*os.File    // читаемые концы труб вывода

	state   string
	code    *int64
	ended   int64
	waited  bool   // конец запуска уже отдан ответом
	waiting int    // сколько запросов сейчас ждут конца запуска
	killing string // снимается: чем кончится
	timers  []*time.Timer
}

// scripts — запуски этого Keeper.
type scripts struct {
	mu     sync.Mutex
	runs   map[string]*script
	closed bool // Keeper остановлен: новых запусков нет
}

// shellCall — запрос скриптов: ответ либо слово отказа с причиной.
func (k *Keeper) shellCall(typ, from string, b []byte) (result any, word, why string) {
	if typ == "shell.info" {
		return shellInfo(), "", ""
	}
	if typ == "shell.run" {
		var in wire.WireShellRunIn
		if err := json.Unmarshal(b, &in); err != nil {
			return nil, wire.WireWordBadInput, "shell.run: " + err.Error()
		}
		s, word, why := k.shellStart(in, from)
		if word != "" {
			return nil, word, why
		}
		k.shellWait(s, in.Wait)
		return k.shellSnap(s), "", ""
	}
	var in wire.WireShellRunRef
	if err := json.Unmarshal(b, &in); err != nil {
		return nil, wire.WireWordBadInput, typ + ": " + err.Error()
	}
	k.sh.mu.Lock()
	s := k.sh.runs[in.Run]
	k.sh.mu.Unlock()
	if s == nil {
		return nil, "no_run", "run " + in.Run + ": запуска нет"
	}
	if typ == "shell.kill" {
		k.shellKill(s, runKilled)
		<-s.over
	} else {
		k.shellWait(s, in.Wait)
	}
	return k.shellSnap(s), "", ""
}

// fromSession — адрес отправителя — сессия: «имя@машина»; служба и Keeper начинаются с точки, у человека и устройства в адресе «~».
func fromSession(addr string) bool {
	return strings.Index(addr, "@") > 0 && !strings.HasPrefix(addr, ".") && !strings.Contains(addr, "~")
}

// clientDir — папка от клиента: «~» и «~/…» — от домашней, полный путь как есть, иначе пусто.
func clientDir(path, home string) string {
	switch {
	case path == "~":
		return home
	case strings.HasPrefix(path, "~/"):
		return filepath.Join(home, path[2:])
	case filepath.IsAbs(path):
		return path
	}
	return ""
}

// shellStart — запуск скрипта: оболочка в своей группе процессов, вывод — в файлы папки запуска.
func (k *Keeper) shellStart(in wire.WireShellRunIn, from string) (s *script, word, why string) {
	asked := in.Shell
	if asked == "" {
		asked = "bash"
		if onWindows {
			asked = "powershell"
		}
	}
	name := asked
	if name == "powershell" && !onWindows {
		name = "pwsh"
	}
	path := ""
	if slices.Contains(shellNames, name) {
		path = shellPath(name)
	}
	if path == "" {
		return nil, "no_shell", asked + ": на машине " + k.machine + " нет"
	}
	home, _ := os.UserHomeDir()
	where := home
	if in.Cwd != "" {
		where = clientDir(in.Cwd, home)
	}
	if st, err := os.Stat(where); where == "" || err != nil || !st.IsDir() {
		return nil, "bad_dir", "shell.run: папки " + in.Cwd + " нет"
	}
	failed := func(err error) (*script, string, string) {
		return nil, wire.WireWordModuleFailed, "shell.run: " + err.Error()
	}
	// папка запуска — своя и новая: общая папка в tmp у двух Keeper одного компьютера (два флота, два пользователя ОС) закрыта второму
	dir, err := os.MkdirTemp("", "sb2-shell-")
	if err != nil {
		return failed(err)
	}
	var open []*os.File
	undo := func(err error) (*script, string, string) {
		for _, f := range open {
			f.Close()
		}
		os.RemoveAll(dir)
		return failed(err)
	}
	keep := func(f *os.File, err error) *os.File {
		if err == nil {
			open = append(open, f)
		}
		return f
	}
	out := filepath.Join(dir, "files")
	file, text := "script.ps1", psUTF8+in.Script
	args := append(slices.Clone(psArgs), "-File", filepath.Join(dir, file))
	if onWindows {
		args = append(slices.Clone(psArgs), "-ExecutionPolicy", "Bypass", "-File", filepath.Join(dir, file))
	}
	switch name {
	case "bash":
		file, text = "script.sh", in.Script
		args = []string{filepath.Join(dir, file)}
	case "node":
		file, text = "script.mjs", in.Script
		args = []string{filepath.Join(dir, file)}
	}
	input := os.DevNull
	if in.Stdin != "" {
		input = filepath.Join(dir, "stdin")
		err = os.WriteFile(input, []byte(in.Stdin), 0o600)
	}
	if err == nil {
		err = os.Mkdir(out, 0o700)
	}
	if err == nil {
		err = os.WriteFile(filepath.Join(dir, file), []byte(text), 0o600)
	}
	if err != nil {
		return undo(err)
	}
	var sinks [3]*os.File // out, stdout, stderr
	for i, n := range []string{"out", "stdout", "stderr"} {
		if sinks[i] = keep(os.Create(filepath.Join(dir, n))); sinks[i] == nil {
			return undo(fmt.Errorf("файл вывода %s не создан", n))
		}
	}
	stdin := keep(os.Open(input))
	if stdin == nil {
		return undo(fmt.Errorf("ввод скрипта не открыт"))
	}
	var rd, wr [2]*os.File
	for i := range rd {
		if rd[i], wr[i], err = os.Pipe(); err != nil {
			return undo(err)
		}
		open = append(open, rd[i], wr[i])
	}
	s = &script{id: "x" + newID(), dir: dir, started: time.Now().UnixMilli(), state: runRunning, over: make(chan struct{}), drained: make(chan struct{}), cut: make(chan struct{}), pipes: rd[:]}
	if fromSession(from) {
		s.owner = from
	}
	k.sh.mu.Lock()
	if k.sh.closed {
		k.sh.mu.Unlock()
		return undo(fmt.Errorf("Keeper остановлен"))
	}
	s.p, err = startProc(append([]string{path}, args...), where, append(os.Environ(), "SB_OUT="+out), stdin, wr[0], wr[1])
	if err != nil {
		k.sh.mu.Unlock()
		return undo(err)
	}
	k.sh.runs[s.id] = s
	s.timers = append(s.timers, time.AfterFunc(runLife, func() { k.shellKill(s, runStopped) }))
	if in.Timeout > 0 {
		s.timers = append(s.timers, time.AfterFunc(time.Duration(in.Timeout*float64(time.Second)), func() { k.shellKill(s, runTimeout) }))
	}
	k.sh.mu.Unlock()
	stdin.Close()
	wr[0].Close()
	wr[1].Close()
	line, _, _ := strings.Cut(in.Script, "\n")
	k.note("run_start", "run", s.id, "from", from, "shell", name, "pid", s.p.pid, "line", cut(line, 200))
	// вывод — в файлы по мере прихода: запись не ждёт закрытия потоков, их могут держать фоновые дети скрипта
	var wmu sync.Mutex
	var readers sync.WaitGroup
	for i, r := range rd {
		readers.Add(1)
		go func() {
			defer readers.Done()
			defer r.Close()
			buf := make([]byte, 64<<10)
			for {
				n, err := r.Read(buf)
				if n > 0 {
					wmu.Lock()
					sinks[i+1].Write(buf[:n])
					sinks[0].Write(buf[:n])
					wmu.Unlock()
				}
				if err != nil {
					return
				}
			}
		}()
	}
	go func() {
		readers.Wait()
		for _, f := range sinks {
			f.Close()
		}
		close(s.drained)
	}()
	go func() {
		code := s.p.wait()
		k.sh.mu.Lock()
		killed := s.killing != ""
		k.sh.mu.Unlock()
		// Последние куски вывода Keeper дочитывает после выхода оболочки. Потоки больше никто не держит — ждём их конца: система их уже
		// закрыла, отстаёт только сам Keeper, на занятом процессоре — на сотни миллисекунд; предел этого ожидания — снятие запуска (запрос
		// или предел жизни): вывод может держать процесс вне дерева запуска, о котором система не скажет. Держат фоновые дети или запуск
		// уже снят — ждём не дольше outDrain. Вывод за outDrain не кончился, а держать его некому — строка журнала run_out_wait.
		drained := outEnd(
			func() bool { return s.p.end(killed, s.pipes) && !killed }, // снятый запуск кончен, когда кончено снятие дерева
			func() <-chan time.Time { return time.After(outDrain) },
			s.drained, s.cut,
			func() { k.note("run_out_wait", "run", s.id, "pid", s.p.pid) })
		k.shellEnded(s, code, drained)
	}()
	return s, "", ""
}

// outEnd — конец вывода запуска после выхода оболочки; возврат — вывод дочитан. Срок дочитки (limit) заводится после end: на Windows end
// сам ждёт «пусто» задания до outDrain, и срок, заведённый раньше, к его возврату уже вышел бы — запуск был бы назван ждущим вывода (wait)
// перед дочиткой, которая кончается сразу.
func outEnd(end func() bool, limit func() <-chan time.Time, drained, cut <-chan struct{}, wait func()) bool {
	free := end()
	if outDrained(drained, nil, limit()) {
		return true
	}
	if !free {
		return false
	}
	wait()
	return outDrained(drained, cut, nil)
}

// outDrained — дождаться конца вывода (drained) до снятия запуска (cut) или срока (limit); возврат — вывод дочитан к концу ожидания.
func outDrained(drained, cut <-chan struct{}, limit <-chan time.Time) bool {
	select {
	case <-drained:
	case <-cut:
	case <-limit:
	}
	select {
	case <-drained:
		return true
	default:
		return false
	}
}

// cut — не больше n знаков строки.
func cut(s string, n int) string {
	if r := []rune(s); len(r) > n {
		return string(r[:n])
	}
	return s
}

// shellEnded — запуск кончен: состояние, срок хранения итога, сообщение сессии, которая его не дождалась.
// drained — вывод дочитан до конца к этому мигу: нет — в итоге может не быть его хвоста, и строка журнала это называет.
func (k *Keeper) shellEnded(s *script, code int, drained bool) {
	k.sh.mu.Lock()
	for _, t := range s.timers {
		t.Stop()
	}
	s.ended = time.Now().UnixMilli()
	switch {
	case s.killing != "":
		s.state = s.killing
	case code == 0:
		s.state = runDone
	default:
		s.state = runFailed
	}
	if s.killing == "" && code >= 0 { // оболочку снял сигнал — кода нет
		c := int64(code)
		s.code = &c
	}
	state, tell := s.state, s.owner != "" && !s.waited && s.waiting == 0
	text := fmt.Sprintf("Запуск %s на %s кончился: %s", s.id, k.machine, state)
	if s.code != nil {
		text += fmt.Sprintf(", код %d", *s.code)
	}
	s.timers = []*time.Timer{time.AfterFunc(runTTL, func() { k.shellForget(s) })}
	k.sh.mu.Unlock()
	var bytes int64
	if st, err := os.Stat(filepath.Join(s.dir, "out")); err == nil {
		bytes = st.Size()
	}
	kv := []any{"run", s.id, "state", state, "ms", s.ended - s.started, "bytes", bytes, "drained", drained}
	if s.code != nil {
		kv = append(kv, "code", *s.code)
	}
	k.note("run_end", kv...)
	if tell {
		// сессия пустила запуск и не дождалась — конец придёт ей сообщением; остановка Keeper ждёт его до предела запроса
		k.links.Add(1)
		go func() {
			defer k.links.Done()
			ctx, cancel := context.WithTimeout(context.Background(), callWait)
			defer cancel()
			var r reply
			f := map[string]any{"type": "notice", "id": "r" + newID(), "trace": "t" + newID(), "to": s.owner, "kind": "news",
				"text": text + ". Вывод — shell_wait с run " + s.id + "."}
			if err := k.post(ctx, f, &r); err != nil {
				k.warn("run_message", "run", s.id, "to", s.owner, "why", err.Error())
			} else if !r.OK {
				k.warn("run_message", "run", s.id, "to", s.owner, "why", r.Error+" "+r.Why)
			}
		}()
	}
	close(s.over)
}

// shellKill — погасить дерево запуска; as — чем он кончится: снят, предел запроса или предел жизни. Конец — закрытие s.over.
func (k *Keeper) shellKill(s *script, as string) {
	k.sh.mu.Lock()
	if s.ended != 0 || s.killing != "" {
		k.sh.mu.Unlock()
		return
	}
	s.killing = as
	for _, t := range s.timers {
		t.Stop()
	}
	k.sh.mu.Unlock()
	close(s.cut)
	s.p.kill()
}

// shellWait — ждать конца запуска не дольше seconds; кончился — итог отдан ответом, сообщения сессии не будет.
func (k *Keeper) shellWait(s *script, seconds float64) {
	if seconds > 0 {
		k.sh.mu.Lock()
		s.waiting++
		k.sh.mu.Unlock()
		t := time.NewTimer(time.Duration(seconds * float64(time.Second)))
		select {
		case <-s.over:
		case <-t.C:
		}
		t.Stop()
	}
	k.sh.mu.Lock()
	if seconds > 0 {
		s.waiting--
	}
	if s.ended != 0 {
		s.waited = true
	}
	k.sh.mu.Unlock()
}

// shellSnap — снимок запуска: состояние, хвосты вывода, у конченного — файлы из $SB_OUT.
func (k *Keeper) shellSnap(s *script) wire.WireRun {
	k.sh.mu.Lock()
	r := wire.WireRun{Run: s.id, State: s.state, Code: s.code, Started: s.started, Ended: s.ended}
	k.sh.mu.Unlock()
	if r.Ended != 0 {
		r.Ms = r.Ended - r.Started
		r.Files = outFiles(filepath.Join(s.dir, "files"))
	}
	r.Out, r.Stdout, r.Stderr = outTail(filepath.Join(s.dir, "out")), outTail(filepath.Join(s.dir, "stdout")), outTail(filepath.Join(s.dir, "stderr"))
	return r
}

// outTail — хвост файла вывода: не больше outMax знаков; файла нет (скрипт мог стереть свою папку) — пусто.
func outTail(file string) string {
	f, err := os.Open(file)
	if err != nil {
		return ""
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil {
		return ""
	}
	from := max(st.Size()-outMax*utf8.UTFMax, 0)
	b := make([]byte, st.Size()-from)
	n, _ := f.ReadAt(b, from)
	b = b[:n]
	for from > 0 && len(b) > 0 && !utf8.RuneStart(b[0]) { // чтение началось посреди знака
		b = b[1:]
	}
	at := len(b)
	for i := 0; i < outMax && at > 0; i++ {
		_, size := utf8.DecodeLastRune(b[:at])
		at -= size
	}
	return string(b[at:])
}

// outFiles — файлы, которые скрипт положил в $SB_OUT: небольшие — целиком.
func outFiles(dir string) (out []wire.WireRunFilesItem) {
	left := int64(filesMax)
	filepath.WalkDir(dir, func(path string, d fs.DirEntry, err error) error {
		if err != nil || !d.Type().IsRegular() {
			return nil
		}
		st, err := d.Info()
		if err != nil {
			return nil
		}
		rel, _ := filepath.Rel(dir, path)
		item := wire.WireRunFilesItem{Name: filepath.ToSlash(rel), Size: st.Size()}
		if item.Size <= fileMax && item.Size <= left {
			if b, err := os.ReadFile(path); err == nil {
				left -= item.Size
				item.Base64 = base64.StdEncoding.EncodeToString(b)
			}
		}
		out = append(out, item)
		return nil
	})
	return out
}

// shellForget — итог запуска убран: запись, трубы вывода, папка.
func (k *Keeper) shellForget(s *script) {
	k.sh.mu.Lock()
	delete(k.sh.runs, s.id)
	for _, t := range s.timers {
		t.Stop()
	}
	k.sh.mu.Unlock()
	for _, r := range s.pipes { // трубы могут держать фоновые дети скрипта: чтение кончается здесь
		r.Close()
	}
	<-s.drained
	if err := os.RemoveAll(s.dir); err != nil {
		// папку держит процесс, который скрипт пустил в фон
		k.warn("run_forget", "run", s.id, "why", err.Error())
	}
}

// shellStop — остановка Keeper: новых запусков нет, идущие гаснут (killed), итоги убраны.
func (k *Keeper) shellStop() {
	k.sh.mu.Lock()
	k.sh.closed = true
	var all []*script
	for _, s := range k.sh.runs {
		all = append(all, s)
	}
	k.sh.mu.Unlock()
	for _, s := range all {
		k.shellKill(s, runKilled)
	}
	for _, s := range all {
		<-s.over
		k.shellForget(s)
	}
}

var versionRe = regexp.MustCompile(`\d+(\.\d+)+`)

// shellInfo — что это за машина: ОС, оболочки с путём и версией, папка пользователя; node — версия Node, если он на машине есть.
func shellInfo() wire.WireShellInfo {
	home, _ := os.UserHomeDir()
	info := wire.WireShellInfo{Os: osName(), Shells: []string{}, Home: home, Found: make([]wire.WireShellInfoFoundItem, 0, len(shellNames))}
	var wg sync.WaitGroup
	for _, name := range shellNames {
		path := shellPath(name)
		if path == "" {
			continue
		}
		info.Shells = append(info.Shells, name)
		info.Found = append(info.Found, wire.WireShellInfoFoundItem{Shell: name, Path: path})
		item := &info.Found[len(info.Found)-1]
		wg.Add(1)
		go func() {
			defer wg.Done()
			args := []string{"--version"}
			if name == "powershell" {
				args = append(slices.Clone(psArgs), "-Command", "$PSVersionTable.PSVersion.ToString()")
			}
			ctx, cancel := context.WithTimeout(context.Background(), versionWait)
			defer cancel()
			cmd := exec.CommandContext(ctx, path, args...)
			cmd.WaitDelay = waitDelay
			hold.Detached(cmd) // без окна: у службы консоли нет
			out, _ := cmd.Output()
			if v := versionRe.FindString(string(out)); v != "" {
				item.Version = &v
			}
		}()
	}
	wg.Wait()
	for _, f := range info.Found {
		if f.Shell == "node" && f.Version != nil {
			info.Node = "v" + *f.Version
		}
	}
	return info
}
