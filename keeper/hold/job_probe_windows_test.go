//go:build windows

package hold

import (
	"bufio"
	"fmt"
	"io"
	"os"
	"os/exec"
	"strconv"
	"strings"
	"syscall"
	"testing"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Проба: как запустить программу так, чтобы она была в задании до своего первого шага. Два документированных способа:
//   список — CreateProcess со списком заданий в атрибутах (PROC_THREAD_ATTRIBUTE_JOB_LIST): процесс рождается уже в задании;
//   пауза  — запуск приостановленным (CREATE_SUSPENDED), привязка к заданию, продолжение главного потока.
// Свойство одно на оба: программа и её потомок, запущенный первым же её действием, числятся в задании; привязка не удалась —
// программа не сделала ни шага и её процесса нет.

const (
	probeEnv = "SB_JOB_PROBE"
	// PROC_THREAD_ATTRIBUTE_JOB_LIST: номер 13 с признаком «значение — вход» (ProcThreadAttributeValue(13, FALSE, TRUE, FALSE)); в x/sys его нет.
	procThreadAttributeJobList = 0x0002000D
	probeLimit                 = 20 * time.Second
)

// Подставная программа — сам файл теста: первым действием запускает потомка, называет его номер и ждёт конца ввода.
func init() {
	switch os.Getenv(probeEnv) {
	case "parent":
		child := exec.Command(os.Args[0])
		child.Env = append(os.Environ(), probeEnv+"=child")
		if err := child.Start(); err != nil {
			fmt.Println("сбой запуска потомка:", err)
			os.Exit(3)
		}
		fmt.Println(child.Process.Pid)
		io.Copy(io.Discard, os.Stdin)
		os.Exit(0)
	case "child":
		time.Sleep(time.Minute) // предел жизни потомка, если проба его не сняла
		os.Exit(0)
	}
}

// probeRun — запущенная программа пробы: её номер, вывод и её описатель для снятия.
type probeRun struct {
	pid  uint32
	out  io.ReadCloser
	proc windows.Handle
}

// startByList — способ «список»: задание — в атрибутах запуска, вместе со списком наследуемых описателей.
func startByList(exe string, job windows.Handle) (*probeRun, error) {
	outR, outW, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	defer outW.Close()
	inR, inW, err := os.Pipe()
	if err != nil {
		outR.Close()
		return nil, err
	}
	defer inR.Close()
	fail := func(err error) (*probeRun, error) { outR.Close(); inW.Close(); return nil, err }

	inherit := []windows.Handle{windows.Handle(inR.Fd()), windows.Handle(outW.Fd())}
	for _, h := range inherit {
		if err := windows.SetHandleInformation(h, windows.HANDLE_FLAG_INHERIT, windows.HANDLE_FLAG_INHERIT); err != nil {
			return fail(err)
		}
	}
	attrs, err := windows.NewProcThreadAttributeList(2)
	if err != nil {
		return fail(err)
	}
	defer attrs.Delete()
	if err := attrs.Update(windows.PROC_THREAD_ATTRIBUTE_HANDLE_LIST, unsafe.Pointer(&inherit[0]), uintptr(len(inherit))*unsafe.Sizeof(inherit[0])); err != nil {
		return fail(err)
	}
	jobs := []windows.Handle{job}
	if err := attrs.Update(procThreadAttributeJobList, unsafe.Pointer(&jobs[0]), unsafe.Sizeof(jobs[0])); err != nil {
		return fail(err)
	}
	si := windows.StartupInfoEx{ProcThreadAttributeList: attrs.List()}
	si.Cb = uint32(unsafe.Sizeof(si))
	si.Flags = windows.STARTF_USESTDHANDLES
	si.StdInput, si.StdOutput, si.StdErr = inherit[0], inherit[1], inherit[1]
	line, err := windows.UTF16PtrFromString(windows.ComposeCommandLine([]string{exe}))
	if err != nil {
		return fail(err)
	}
	env, err := envBlock(append(os.Environ(), probeEnv+"=parent"))
	if err != nil {
		return fail(err)
	}
	var pi windows.ProcessInformation
	flags := uint32(windows.EXTENDED_STARTUPINFO_PRESENT | windows.CREATE_UNICODE_ENVIRONMENT | windows.CREATE_NEW_PROCESS_GROUP | windows.CREATE_NO_WINDOW)
	if err := windows.CreateProcess(nil, line, nil, nil, true, flags, env, nil, &si.StartupInfo, &pi); err != nil {
		return fail(err)
	}
	windows.CloseHandle(pi.Thread)
	go func() { windows.WaitForSingleObject(pi.Process, windows.INFINITE); inW.Close() }() // ввод программы открыт, пока она жива
	return &probeRun{pid: pi.ProcessId, out: outR, proc: pi.Process}, nil
}

// envBlock — окружение одной строкой UTF-16: записи через нуль, в конце два нуля; у повторного имени берётся последнее значение.
func envBlock(env []string) (*uint16, error) {
	last := map[string]int{}
	for i, kv := range env {
		last[strings.ToUpper(strings.SplitN(kv, "=", 2)[0])] = i
	}
	var block []uint16
	for i, kv := range env {
		if last[strings.ToUpper(strings.SplitN(kv, "=", 2)[0])] != i {
			continue
		}
		u, err := windows.UTF16FromString(kv)
		if err != nil {
			return nil, err
		}
		block = append(block, u...)
	}
	block = append(block, 0)
	return &block[0], nil
}

// startByPause — способ «пауза»: процесс создан приостановленным, привязан к заданию, главный поток продолжен. Привязка не удалась —
// приостановленный процесс снят: программа не сделала ни шага.
func startByPause(exe string, job windows.Handle) (*probeRun, error) {
	cmd := exec.Command(exe)
	cmd.Env = append(os.Environ(), probeEnv+"=parent")
	cmd.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.CREATE_SUSPENDED | windows.CREATE_NEW_PROCESS_GROUP | windows.CREATE_NO_WINDOW}
	out, err := cmd.StdoutPipe()
	if err != nil {
		return nil, err
	}
	if _, err := cmd.StdinPipe(); err != nil { // ввод программы открыт, пока жива проба
		return nil, err
	}
	if err := cmd.Start(); err != nil {
		return nil, err
	}
	pid := uint32(cmd.Process.Pid)
	drop := func(err error) (*probeRun, error) { cmd.Process.Kill(); cmd.Wait(); return nil, err }
	h, err := windows.OpenProcess(windows.PROCESS_SET_QUOTA|windows.PROCESS_TERMINATE|windows.SYNCHRONIZE, false, pid)
	if err != nil {
		return drop(err)
	}
	if err := windows.AssignProcessToJobObject(job, h); err != nil {
		windows.CloseHandle(h)
		return drop(err)
	}
	if err := resumeThreads(pid); err != nil {
		windows.CloseHandle(h)
		return drop(err)
	}
	go cmd.Wait()
	return &probeRun{pid: pid, out: out, proc: h}, nil
}

// resumeThreads — продолжить потоки приостановленного процесса: у только что созданного он один, главный.
func resumeThreads(pid uint32) error {
	snap, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPTHREAD, 0)
	if err != nil {
		return err
	}
	defer windows.CloseHandle(snap)
	var e windows.ThreadEntry32
	e.Size = uint32(unsafe.Sizeof(e))
	n := 0
	for err = windows.Thread32First(snap, &e); err == nil; err = windows.Thread32Next(snap, &e) {
		if e.OwnerProcessID != pid {
			continue
		}
		th, err := windows.OpenThread(windows.THREAD_SUSPEND_RESUME, false, e.ThreadID)
		if err != nil {
			return err
		}
		_, err = windows.ResumeThread(th)
		windows.CloseHandle(th)
		if err != nil {
			return err
		}
		n++
	}
	if n == 0 {
		return fmt.Errorf("у процесса %d потоков не найдено", pid)
	}
	return nil
}

// jobPids — номера процессов, которые числятся в задании.
func jobPids(t *testing.T, job windows.Handle) map[uint32]bool {
	var list struct {
		Assigned, InList uint32
		Pids             [64]uintptr
	}
	if err := windows.QueryInformationJobObject(job, windows.JobObjectBasicProcessIdList, uintptr(unsafe.Pointer(&list)), uint32(unsafe.Sizeof(list)), nil); err != nil {
		t.Fatalf("список процессов задания: %v", err)
	}
	in := map[uint32]bool{}
	for _, p := range list.Pids[:list.InList] {
		in[uint32(p)] = true
	}
	return in
}

// firstLine — первая строка вывода программы, за предел пробы.
func firstLine(out io.Reader) (string, error) {
	type got struct {
		s   string
		err error
	}
	ch := make(chan got, 1)
	go func() {
		s, err := bufio.NewReader(out).ReadString('\n')
		ch <- got{strings.TrimSpace(s), err}
	}()
	select {
	case g := <-ch:
		return g.s, g.err
	case <-time.After(probeLimit):
		return "", fmt.Errorf("строки нет за %v", probeLimit)
	}
}

func TestJobBeforeFirstStep(t *testing.T) {
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	ways := []struct {
		name  string
		start func(string, windows.Handle) (*probeRun, error)
	}{{"список заданий в атрибутах запуска", startByList}, {"приостановленный запуск, привязка, продолжение", startByPause}}
	for _, w := range ways {
		t.Run(w.name, func(t *testing.T) {
			job, err := windows.CreateJobObject(nil, nil)
			if err != nil {
				t.Fatal(err)
			}
			defer windows.CloseHandle(job)
			defer windows.TerminateJobObject(job, 1)
			run, err := w.start(exe, job)
			if err != nil {
				t.Fatalf("запуск: %v", err)
			}
			defer windows.CloseHandle(run.proc)
			defer windows.TerminateProcess(run.proc, 1) // вне задания программа не остаётся и при красной пробе
			defer run.out.Close()
			line, err := firstLine(run.out)
			if err != nil {
				t.Fatalf("программа не назвала потомка: %q, %v", line, err)
			}
			child, err := strconv.Atoi(line)
			if err != nil {
				t.Fatalf("программа не назвала потомка: %q", line)
			}
			in := jobPids(t, job)
			if !in[run.pid] || !in[uint32(child)] {
				t.Fatalf("в задании %v; программа %d, её потомок %d — должны числиться оба", in, run.pid, child)
			}
			// задание снято — нет ни программы, ни потомка
			windows.TerminateJobObject(job, 1)
			if !WaitGone(int(run.pid), probeLimit) || !WaitGone(child, probeLimit) {
				t.Fatalf("после снятия задания живы: программа %v, потомок %v", Alive(int(run.pid)), Alive(child))
			}
		})
		t.Run(w.name+": привязка не удалась", func(t *testing.T) {
			// подставной сбой: описатель задания уже закрыт
			job, err := windows.CreateJobObject(nil, nil)
			if err != nil {
				t.Fatal(err)
			}
			windows.CloseHandle(job)
			before := children(t)
			run, err := w.start(exe, job)
			if err == nil {
				windows.TerminateProcess(run.proc, 1)
				t.Fatalf("запуск с негодным заданием прошёл: процесс %d", run.pid)
			}
			// программа не сделала ни шага: её процесса нет
			for pid := range children(t) {
				if !before[pid] && Alive(int(pid)) {
					Kill(int(pid))
					t.Fatalf("после отказа (%v) остался процесс %d", err, pid)
				}
			}
		})
	}
}

// children — номера процессов, чей родитель — этот тест.
func children(t *testing.T) map[uint32]bool {
	snap, err := windows.CreateToolhelp32Snapshot(windows.TH32CS_SNAPPROCESS, 0)
	if err != nil {
		t.Fatal(err)
	}
	defer windows.CloseHandle(snap)
	var e windows.ProcessEntry32
	e.Size = uint32(unsafe.Sizeof(e))
	me, got := uint32(os.Getpid()), map[uint32]bool{}
	for err = windows.Process32First(snap, &e); err == nil; err = windows.Process32Next(snap, &e) {
		if e.ParentProcessID == me {
			got[e.ProcessID] = true
		}
	}
	return got
}
