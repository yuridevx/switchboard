package hold

import (
	"bufio"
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
// закрыто, его процессы сняты. С --detach-children задание отпускает того, кто запущен вне его явно: так уходит держатель сессии Host
// (Settle); остальные потомки программы — в задании, «убей» снимает их вместе с ней.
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

// groupEnv — переменная, которой держателю названа группа ОС запустившего; на Windows её значение — groupJob: «ты в задании флота».
const (
	groupEnv = "SB_CGROUP"
	groupJob = "job"
)

// Settle — держатель, запущенный из задания флота, в нём не остаётся: иначе «убей» снял бы его вместе с запустившим. Процесс из задания
// не выходит — вне задания рождается только новый: держатель запускает себя же вне задания, с теми же вводом и выводом ошибок, передаёт
// его строку о себе запустившему и выходит с кодом 0; копия вышла без строки — с её кодом. Сюда возвращается только копия и держатель,
// которому группа не названа.
func Settle(base string) error {
	if base == "" {
		return nil
	}
	os.Unsetenv(groupEnv) // копии и её программе группа не названа
	me, err := os.Executable()
	if err != nil {
		return noGroup(err)
	}
	r, w, err := os.Pipe()
	if err != nil {
		return noGroup(err)
	}
	pi, err := spawn(me, windows.GetCommandLine(), nil, []*os.File{os.Stdin, w, os.Stderr}, 0, windows.CREATE_BREAKAWAY_FROM_JOB)
	if err != nil {
		return noGroup(err)
	}
	w.Close()
	if line, err := bufio.NewReader(r).ReadBytes('\n'); err == nil {
		os.Stdout.Write(line)
		os.Exit(0)
	}
	var code uint32 = 1
	windows.WaitForSingleObject(pi.Process, windows.INFINITE)
	windows.GetExitCodeProcess(pi.Process, &code)
	os.Exit(int(code))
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
	if t.detach {
		os.Setenv(groupEnv, groupJob) // окружение программы — окружение держателя: её держатели узнают, что рождены в задании
	}
	pi, err := spawn(path, line, dir, []*os.File{p.Stdin, p.Stdout, p.Stderr}, t.job, 0)
	if err != nil {
		if _, bad := t.count(); bad != nil {
			return 0, nil, noGroup(err)
		}
		return 0, nil, err
	}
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

// spawn — процесс одним вызовом системы: наследует только std, без окна, в своей группе процессов; job не ноль — рождается уже в этом
// задании. Описатель потока закрыт, описатель процесса — вызвавшему.
func spawn(path string, line, dir *uint16, std []*os.File, job windows.Handle, flags uint32) (pi windows.ProcessInformation, err error) {
	var inherit []windows.Handle
	for _, f := range std {
		h := windows.Handle(f.Fd())
		if err := windows.SetHandleInformation(h, windows.HANDLE_FLAG_INHERIT, windows.HANDLE_FLAG_INHERIT); err != nil {
			return pi, err
		}
		if !slices.Contains(inherit, h) { // один файл на два потока — в списке один раз
			inherit = append(inherit, h)
		}
	}
	attrs, err := windows.NewProcThreadAttributeList(2)
	if err != nil {
		return pi, err
	}
	defer attrs.Delete()
	if err := attrs.Update(windows.PROC_THREAD_ATTRIBUTE_HANDLE_LIST, unsafe.Pointer(&inherit[0]), uintptr(len(inherit))*unsafe.Sizeof(inherit[0])); err != nil {
		return pi, err
	}
	if job != 0 {
		jobs := []windows.Handle{job}
		if err := attrs.Update(procThreadAttributeJobList, unsafe.Pointer(&jobs[0]), unsafe.Sizeof(jobs[0])); err != nil {
			return pi, err
		}
	}
	si := windows.StartupInfoEx{ProcThreadAttributeList: attrs.List()}
	si.Cb = uint32(unsafe.Sizeof(si))
	si.Flags = windows.STARTF_USESTDHANDLES
	si.StdInput, si.StdOutput, si.StdErr = windows.Handle(std[0].Fd()), windows.Handle(std[1].Fd()), windows.Handle(std[2].Fd())
	app, err := windows.UTF16PtrFromString(path)
	if err != nil {
		return pi, err
	}
	flags |= windows.EXTENDED_STARTUPINFO_PRESENT | windows.CREATE_NEW_PROCESS_GROUP | windows.CREATE_NO_WINDOW
	if err := windows.CreateProcess(app, line, nil, nil, true, flags, nil, dir, &si.StartupInfo, &pi); err != nil {
		return pi, err
	}
	windows.CloseHandle(pi.Thread)
	return pi, nil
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

// reap — обычный выход программы: задание снято; с --detach-children оставшиеся только сосчитаны — их снимет закрытие задания. Возврат —
// сколько осталось.
func (t *Tree) reap() int {
	if t.detach {
		n, _ := t.count()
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
