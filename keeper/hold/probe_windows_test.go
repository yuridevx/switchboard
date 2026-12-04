//go:build windows

package hold

import (
	"fmt"
	"os"
	"os/exec"
	"syscall"
	"testing"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Замер (временный): что делает CREATE_BREAKAWAY_FROM_JOB во вложенных заданиях.

var isProcessInJob = windows.NewLazySystemDLL("kernel32.dll").NewProc("IsProcessInJob")

func probeFacts(who string) {
	var in bool
	var raw int32
	r, _, e1 := isProcessInJob.Call(uintptr(windows.CurrentProcess()), 0, uintptr(unsafe.Pointer(&raw)))
	in = raw != 0
	if r != 0 {
		e1 = nil
	}
	var info windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	e2 := windows.QueryInformationJobObject(0, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info)), nil)
	fmt.Printf("%s pid=%d in_job=%v(%v) flags=0x%x(%v)\n", who, os.Getpid(), in, e1, info.BasicLimitInformation.LimitFlags, e2)
}

func probeJob(flags uint32) *Tree {
	t, err := NewTree("", "", false)
	if err != nil {
		fmt.Println("job:", err)
		os.Exit(3)
	}
	var info windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	info.BasicLimitInformation.LimitFlags = windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE | flags
	if _, err := windows.SetInformationJobObject(t.job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info))); err != nil {
		fmt.Println("limits:", err)
		os.Exit(3)
	}
	return t
}

func probeRun(t *Tree, mode string) {
	os.Setenv("SB_PROBE", mode)
	_, wait, err := t.Start(Program{Argv: []string{os.Args[0]}, Stdin: os.Stdin, Stdout: os.Stdout, Stderr: os.Stdout})
	if err != nil {
		fmt.Printf("start %s: %v\n", mode, err)
		return
	}
	code, _ := wait()
	var c jobCount
	windows.QueryInformationJobObject(t.job, windows.JobObjectBasicAccountingInformation, uintptr(unsafe.Pointer(&c)), uint32(unsafe.Sizeof(c)), nil)
	fmt.Printf("job of %s: exit=%d total_processes=%d\n", mode, code, c.TotalProcesses)
}

func init() {
	switch mode := os.Getenv("SB_PROBE"); mode {
	case "mid-ok", "mid-silent": // в внешнем задании: создаёт внутреннее и запускает в нём лист
		probeFacts(mode)
		flag := uint32(windows.JOB_OBJECT_LIMIT_BREAKAWAY_OK)
		if mode == "mid-silent" {
			flag = windows.JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK
		}
		probeRun(probeJob(flag), "leaf")
		os.Exit(0)
	case "leaf": // во внутреннем: запускает потомка с выходом из задания и обычного
		probeFacts(mode)
		for _, m := range []struct {
			name  string
			flags uint32
		}{{"out", windows.CREATE_BREAKAWAY_FROM_JOB}, {"plain", 0}} {
			c := exec.Command(os.Args[0])
			c.Env = append(os.Environ(), "SB_PROBE="+m.name)
			c.Stdout, c.Stderr = os.Stdout, os.Stdout
			c.SysProcAttr = &syscall.SysProcAttr{CreationFlags: m.flags}
			err := c.Run()
			no, _ := err.(syscall.Errno)
			if pe, ok := err.(*os.PathError); ok {
				no, _ = pe.Err.(syscall.Errno)
			}
			fmt.Printf("spawn %s: err=%v errno=%d\n", m.name, err, uintptr(no))
		}
		os.Exit(0)
	case "out", "plain":
		probeFacts(mode)
		os.Exit(0)
	}
}

func TestProbeJobs(t *testing.T) {
	probeFacts("test")
	for _, outer := range []struct {
		name  string
		flags uint32
	}{{"outer=none", 0}, {"outer=breakaway_ok", windows.JOB_OBJECT_LIMIT_BREAKAWAY_OK}} {
		for _, mid := range []string{"mid-ok", "mid-silent"} {
			fmt.Printf("--- %s %s\n", outer.name, mid)
			probeRun(probeJob(outer.flags), mid)
		}
	}
	fmt.Println("--- без внешнего: лист прямо в задании breakaway_ok")
	probeRun(probeJob(windows.JOB_OBJECT_LIMIT_BREAKAWAY_OK), "leaf")
	t.Fatal("замер: строки выше")
}
