package hold

import (
	"os"
	"os/exec"
	"slices"
	"strconv"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Tree — группа ОС программы: задание Windows. Программа рождается сразу в нём — задание стоит в атрибутах запуска; держатель умер — задание
// закрыто, его процессы сняты. Задание не отпускает никого; с --detach-children программе назван держатель (groupEnv): к нему уходит
// держатель сессии (Settle), остальные потомки Host остаются в задании и снимаются вместе с ним.
type Tree struct {
	mu     sync.Mutex // «убей» идёт своей горутиной рядом с концом программы
	job    windows.Handle
	port   windows.Handle // сообщения задания: по ним ждём «задание пусто»
	detach bool
	dying  []windows.Handle // процессы задания на миг снятия: по ним ждём, что снятые вышли и отпустили свои папки и файлы
}

// PROC_THREAD_ATTRIBUTE_JOB_LIST: номер 13 с признаком «значение — вход» (ProcThreadAttributeValue(13, FALSE, TRUE, FALSE)); в x/sys его нет.
const procThreadAttributeJobList = 0x0002000D

// jobPort — JOBOBJECT_ASSOCIATE_COMPLETION_PORT; jobCount — JOBOBJECT_BASIC_ACCOUNTING_INFORMATION. В x/sys их нет.
type jobPort struct {
	Key  uintptr
	Port windows.Handle
}

type jobCount struct {
	TotalUserTime, TotalKernelTime, PeriodUserTime, PeriodKernelTime int64
	PageFaults, TotalProcesses, ActiveProcesses, TerminatedProcesses uint32
}

// createJob — создание задания: шов эталона «задание создать нельзя».
var createJob = windows.CreateJobObject

// groupEnv — переменная, которой держателю названа группа ОС запустившего. На Windows держатель с --detach-children называет в ней программе
// свой номер процесса: он сам вне её задания.
const groupEnv = "SB_CGROUP"

// ramEnv — предел памяти программы сессии и каждого её потомка, байты; называет Host. Предел у каждого процесса свой: в памяти отказано тому, кто её
// просит, — при общем на задание отказ получила бы и программа сессии, а не виновник.
const ramEnv = "SB_RAM"

// Settle — держатель уходит из задания того, кто его запустил: иначе снятие этого задания сняло бы и его. Из задания процесс не выходит, а
// выход при запуске (CREATE_BREAKAWAY_FROM_JOB) задание разрешает либо всем, либо никому — им пользуются и чужие программы (среда MSYS из
// Git for Windows запускает так каждого своего потомка). Поэтому задание не отпускает никого, а держатель запускает себя заново потомком
// base — держателя запустившей его программы, который стоит вне её задания, — с теми же вводом и выводом, и сам выходит: строку о себе пишет
// уже второй процесс. Группа не названа — работает как есть. Перезапуск не удался — ErrNoGroup, программа не запущена.
func Settle(base string) error {
	if base == "" {
		return nil
	}
	os.Unsetenv(groupEnv) // второму процессу, программе и её потомкам группа не названа
	pid, err := strconv.Atoi(base)
	if err != nil {
		return noGroup(err)
	}
	parent, err := windows.OpenProcess(windows.PROCESS_CREATE_PROCESS|windows.PROCESS_DUP_HANDLE, false, uint32(pid))
	if err != nil {
		return noGroup(err)
	}
	me, err := os.Executable()
	if err != nil {
		return noGroup(err)
	}
	next := exec.Command(me, os.Args[1:]...)
	next.Stdin, next.Stdout, next.Stderr = os.Stdin, os.Stdout, os.Stderr
	next.SysProcAttr = &syscall.SysProcAttr{ParentProcess: syscall.Handle(parent), CreationFlags: windows.CREATE_NEW_PROCESS_GROUP | windows.CREATE_NO_WINDOW}
	if err := next.Start(); err != nil {
		return noGroup(err)
	}
	os.Exit(0)
	return nil
}

// NewTree — задание для ещё не запущенной программы.
func NewTree(_, _ string, detach bool) (*Tree, error) {
	job, err := createJob(nil, nil)
	if err != nil {
		return nil, noGroup(err)
	}
	t := &Tree{job: job, detach: detach}
	var info windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	info.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
	if n, _ := strconv.ParseUint(os.Getenv(ramEnv), 10, 64); n > 0 {
		info.BasicLimitInformation.LimitFlags |= windows.JOB_OBJECT_LIMIT_PROCESS_MEMORY
		info.ProcessMemoryLimit = uintptr(n)
	}
	_, err = windows.SetInformationJobObject(job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info)))
	if err == nil {
		t.port, err = windows.CreateIoCompletionPort(windows.InvalidHandle, 0, 0, 1)
	}
	if err == nil {
		p := jobPort{Port: t.port}
		_, err = windows.SetInformationJobObject(job, windows.JobObjectAssociateCompletionPortInformation, uintptr(unsafe.Pointer(&p)), uint32(unsafe.Sizeof(p)))
	}
	if err != nil {
		t.close()
		return nil, noGroup(err)
	}
	return t, nil
}

// Start — программа в задании с первого шага: задание и наследуемые описатели — в атрибутах запуска, процесс рождается уже в задании одним
// вызовом системы. Возврат — её номер и ожидание выхода: код. Запуск не удался, а задание не отвечает — ErrNoGroup; процесса нет в обоих случаях.
func (t *Tree) Start(p Program) (int, func() (int, string), error) {
	path, err := exec.LookPath(p.Argv[0])
	if err != nil {
		return 0, nil, err
	}
	if t.detach {
		os.Setenv(groupEnv, strconv.Itoa(os.Getpid())) // окружение программы — окружение держателя: её держатели уходят к нему (Settle)
	}
	std := []*os.File{p.Stdin, p.Stdout, p.Stderr}
	var inherit []windows.Handle
	for _, f := range std {
		h := windows.Handle(f.Fd())
		if err := windows.SetHandleInformation(h, windows.HANDLE_FLAG_INHERIT, windows.HANDLE_FLAG_INHERIT); err != nil {
			return 0, nil, err
		}
		if !slices.Contains(inherit, h) { // один файл на два потока — в списке один раз
			inherit = append(inherit, h)
		}
	}
	attrs, err := windows.NewProcThreadAttributeList(2)
	if err != nil {
		return 0, nil, err
	}
	defer attrs.Delete()
	if err := attrs.Update(windows.PROC_THREAD_ATTRIBUTE_HANDLE_LIST, unsafe.Pointer(&inherit[0]), uintptr(len(inherit))*unsafe.Sizeof(inherit[0])); err != nil {
		return 0, nil, err
	}
	jobs := []windows.Handle{t.job}
	if err := attrs.Update(procThreadAttributeJobList, unsafe.Pointer(&jobs[0]), unsafe.Sizeof(jobs[0])); err != nil {
		return 0, nil, err
	}
	si := windows.StartupInfoEx{ProcThreadAttributeList: attrs.List()}
	si.Cb = uint32(unsafe.Sizeof(si))
	si.Flags = windows.STARTF_USESTDHANDLES
	si.StdInput, si.StdOutput, si.StdErr = windows.Handle(std[0].Fd()), windows.Handle(std[1].Fd()), windows.Handle(std[2].Fd())
	app, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return 0, nil, err
	}
	line, err := windows.UTF16PtrFromString(windows.ComposeCommandLine(p.Argv))
	if err != nil {
		return 0, nil, err
	}
	var dir *uint16
	if p.Dir != "" {
		if dir, err = windows.UTF16PtrFromString(p.Dir); err != nil {
			return 0, nil, err
		}
	}
	var pi windows.ProcessInformation
	flags := uint32(windows.EXTENDED_STARTUPINFO_PRESENT | windows.CREATE_NEW_PROCESS_GROUP | windows.CREATE_NO_WINDOW)
	var env *uint16
	if len(p.Env) > 0 {
		// блок окружения: строки «имя=значение», каждая с нулём в конце, и ещё один ноль
		var block []uint16
		for _, kv := range p.Env {
			u, err := windows.UTF16FromString(kv)
			if err != nil {
				return 0, nil, err
			}
			block = append(block, u...)
		}
		block = append(block, 0)
		env = &block[0]
		flags |= windows.CREATE_UNICODE_ENVIRONMENT
	}
	if err := windows.CreateProcess(app, line, nil, nil, true, flags, env, dir, &si.StartupInfo, &pi); err != nil {
		if _, bad := t.count(); bad != nil {
			return 0, nil, noGroup(err)
		}
		return 0, nil, err
	}
	windows.CloseHandle(pi.Thread)
	return int(pi.ProcessId), func() (int, string) {
		defer windows.CloseHandle(pi.Process)
		var code uint32
		windows.WaitForSingleObject(pi.Process, windows.INFINITE)
		if windows.GetExitCodeProcess(pi.Process, &code) != nil {
			return -1, ""
		}
		return int(code), ""
	}, nil
}

// Kill — снять задание целиком действием системы. Перед снятием берутся описатели его процессов: «задание пусто» система сообщает раньше,
// чем снятый процесс отпустил свою рабочую папку (замер: папка занята 28 раз из 60 ещё 7–23 мс), а описатель процесса срабатывает после.
func (t *Tree) Kill() {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.job == 0 {
		return
	}
	for _, pid := range t.pids() {
		if h, err := windows.OpenProcess(windows.SYNCHRONIZE, false, pid); err == nil {
			t.dying = append(t.dying, h)
		}
	}
	windows.TerminateJobObject(t.job, 1)
}

// pids — номера процессов задания.
func (t *Tree) pids() []uint32 {
	n, _ := t.count()
	buf := make([]uintptr, 2+n+16) // JOBOBJECT_BASIC_PROCESS_ID_LIST: два числа и номера; запас — на родившихся после подсчёта
	windows.QueryInformationJobObject(t.job, windows.JobObjectBasicProcessIdList, uintptr(unsafe.Pointer(&buf[0])), uint32(len(buf))*uint32(unsafe.Sizeof(buf[0])), nil)
	head := (*[2]uint32)(unsafe.Pointer(&buf[0])) // NumberOfAssignedProcesses, NumberOfProcessIdsInList
	var ids []uint32
	for _, id := range buf[1:][:min(int(head[1]), len(buf)-1)] {
		ids = append(ids, uint32(id))
	}
	return ids
}

// count — сколько процессов в задании.
func (t *Tree) count() (int, error) {
	var c jobCount
	err := windows.QueryInformationJobObject(t.job, windows.JobObjectBasicAccountingInformation, uintptr(unsafe.Pointer(&c)), uint32(unsafe.Sizeof(c)), nil)
	return int(c.ActiveProcesses), err
}

// empty — ждать не дольше d, что задание пусто и снятые процессы вышли: каждое сообщение задания — повод пересчитать, выход снятого —
// сигнал его описателя; возврат — сколько процессов осталось.
func (t *Tree) empty(d time.Duration) int {
	limit := time.Now().Add(d)
	for {
		n, _ := t.count()
		wait := time.Until(limit)
		if n == 0 {
			return t.gone(limit)
		}
		if wait <= 0 {
			return n
		}
		var msg uint32
		var key uintptr
		var o *windows.Overlapped
		if windows.GetQueuedCompletionStatus(t.port, &msg, &key, &o, uint32(wait.Milliseconds())+1) != nil {
			n, _ = t.count()
			return n
		}
	}
}

// gone — снятые процессы вышли: сигнал описателя каждого, не позже limit; возврат — сколько не вышло.
func (t *Tree) gone(limit time.Time) (left int) {
	t.mu.Lock()
	dying := t.dying
	t.dying = nil
	t.mu.Unlock()
	for _, h := range dying {
		if e, _ := windows.WaitForSingleObject(h, uint32(max(time.Until(limit), 0).Milliseconds())); e != windows.WAIT_OBJECT_0 {
			left++
		}
		windows.CloseHandle(h)
	}
	return left
}

// reap — обычный выход программы: задание снято; с --detach-children оно не снимается: ушедшие держатели в нём не числятся, оставшиеся — в left
// и живут дальше, как на Linux: с задания снят признак «закрыто — снять всех», иначе их сняло бы закрытие задания в End. «Убей» и смерть
// держателя снимают всех по-прежнему. Возврат — сколько осталось.
func (t *Tree) reap() int {
	if t.detach {
		return t.keep()
	}
	t.Kill()
	return t.empty(emptyWait)
}

// keep — оставшиеся в задании живут дальше: с задания снят признак «закрыто — снять всех»; возврат — сколько их.
func (t *Tree) keep() int {
	n, _ := t.count()
	if n > 0 {
		var info windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
		windows.SetInformationJobObject(t.job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info)))
	}
	return n
}

// Leave — программа вышла сама, а её потомки живут дальше (запуск скрипта: фоновые процессы скрипта не снимаются): ждём не дольше wait,
// что задание опустеет само, и закрываем его — никто не снят; возврат — сколько осталось.
func (t *Tree) Leave(wait time.Duration) int {
	n := t.empty(wait)
	if n > 0 {
		n = t.keep()
	}
	t.close()
	return n
}

// close — задание закрыто.
func (t *Tree) close() {
	t.mu.Lock()
	defer t.mu.Unlock()
	for _, h := range []*windows.Handle{&t.job, &t.port} {
		if *h != 0 {
			windows.CloseHandle(*h)
			*h = 0
		}
	}
	for _, h := range t.dying { // «пусто» не дождались: описатели снятых не держим
		windows.CloseHandle(h)
	}
	t.dying = nil
}

// Detached — держатель живёт без того, кто его запустил: своя группа, без окна.
func Detached(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.CREATE_NEW_PROCESS_GROUP | windows.CREATE_NO_WINDOW}
}
