package hold

import (
	"os"
	"os/exec"
	"slices"
	"sync"
	"syscall"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Tree — группа ОС программы: задание Windows. Программа рождается сразу в нём — задание стоит в атрибутах запуска; держатель умер — задание
// закрыто, его процессы сняты. С --detach-children задание отпускает потомка, запущенного с выходом из задания: так уходит держатель сессии (Settle),
// остальные потомки Host остаются в задании и снимаются вместе с ним.
type Tree struct {
	mu     sync.Mutex // «убей» идёт своей горутиной рядом с концом программы
	job    windows.Handle
	port   windows.Handle // сообщения задания: по ним ждём «задание пусто»
	detach bool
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

// settledEnv — метка второго шага Settle: процесс уже запущен с выходом из задания и повторно не уходит.
const settledEnv = "SB_HOLD_SETTLED"

// Settle — держатель уходит из задания того, кто его запустил: иначе снятие этого задания сняло бы и его. Задание отпускает только того,
// кто запущен с CREATE_BREAKAWAY_FROM_JOB, поэтому держатель запускает себя заново с этим признаком и теми же вводом и выводом, а сам
// выходит: строку о себе пишет уже второй процесс. Держатель не в задании или задание выход не разрешает — работает как есть. Перезапуск
// не удался — ErrNoGroup, программа не запущена.
func Settle(string) error {
	if os.Getenv(settledEnv) != "" {
		os.Unsetenv(settledEnv) // метка — только этому процессу: программе и её потомкам она не достаётся
		return nil
	}
	// нулевой описатель — ближайшее задание самого процесса; он не в задании — отказ системы
	var info windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	err := windows.QueryInformationJobObject(0, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info)), nil)
	if err != nil || info.BasicLimitInformation.LimitFlags&windows.JOB_OBJECT_LIMIT_BREAKAWAY_OK == 0 {
		return nil
	}
	me, err := os.Executable()
	if err != nil {
		return noGroup(err)
	}
	next := exec.Command(me, os.Args[1:]...)
	next.Env = append(os.Environ(), settledEnv+"=1")
	next.Stdin, next.Stdout, next.Stderr = os.Stdin, os.Stdout, os.Stderr
	next.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.CREATE_BREAKAWAY_FROM_JOB | windows.CREATE_NEW_PROCESS_GROUP | windows.CREATE_NO_WINDOW}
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
	if detach {
		info.BasicLimitInformation.LimitFlags |= windows.JOB_OBJECT_LIMIT_BREAKAWAY_OK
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
	if err := windows.CreateProcess(app, line, nil, nil, true, flags, nil, dir, &si.StartupInfo, &pi); err != nil {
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

// Kill — снять задание целиком действием системы.
func (t *Tree) Kill() {
	t.mu.Lock()
	defer t.mu.Unlock()
	if t.job != 0 {
		windows.TerminateJobObject(t.job, 1)
	}
}

// count — сколько процессов в задании.
func (t *Tree) count() (int, error) {
	var c jobCount
	err := windows.QueryInformationJobObject(t.job, windows.JobObjectBasicAccountingInformation, uintptr(unsafe.Pointer(&c)), uint32(unsafe.Sizeof(c)), nil)
	return int(c.ActiveProcesses), err
}

// empty — ждать «задание пусто» не дольше d: каждое сообщение задания — повод пересчитать; возврат — сколько процессов осталось.
func (t *Tree) empty(d time.Duration) int {
	limit := time.Now().Add(d)
	for {
		n, _ := t.count()
		wait := time.Until(limit)
		if n == 0 || wait <= 0 {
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

// reap — обычный выход программы: задание снято; с --detach-children оно не снимается: ушедшие держатели в нём не числятся, оставшиеся — в left
// и живут дальше, как на Linux: с задания снят признак «закрыто — снять всех», иначе их сняло бы закрытие задания в End. «Убей» и смерть
// держателя снимают всех по-прежнему. Возврат — сколько осталось.
func (t *Tree) reap() int {
	if t.detach {
		n, _ := t.count()
		if n > 0 {
			var info windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
			info.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_BREAKAWAY_OK
			windows.SetInformationJobObject(t.job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info)))
		}
		return n
	}
	t.Kill()
	return t.empty(emptyWait)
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
}

// Detached — держатель живёт без того, кто его запустил: своя группа, без окна.
func Detached(cmd *exec.Cmd) {
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.CREATE_NEW_PROCESS_GROUP | windows.CREATE_NO_WINDOW}
}
