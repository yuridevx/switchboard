//go:build windows

package hold

import (
	"bufio"
	"errors"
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

// Эталоны задания Windows. Свойство: программа и потомок, запущенный её первым же действием, числятся в задании — потомков вне задания не
// бывает; задание создать нельзя или программа в него не вошла — ErrNoGroup, программа не сделала ни шага. Источник: тикет шага 2 потока 3
// и задача качества keeper-tree-1.

const (
	kinEnv   = "SB_TREE_TEST"
	kinLimit = 20 * time.Second
)

// Подставная программа — сам файл теста: первым действием запускает потомка, называет его номер и ждёт конца ввода.
func init() {
	switch os.Getenv(kinEnv) {
	case "parent":
		child := exec.Command(os.Args[0])
		child.Env = append(os.Environ(), kinEnv+"=child")
		if err := child.Start(); err != nil {
			fmt.Println("сбой запуска потомка:", err)
			os.Exit(3)
		}
		fmt.Println(child.Process.Pid)
		io.Copy(io.Discard, os.Stdin)
		os.Exit(0)
	case "host": // как Host: обычный потомок и потомок-держатель, который уходит из задания запустившего
		for _, kin := range []string{"child", "settler"} {
			c := exec.Command(os.Args[0])
			c.Env = append(os.Environ(), kinEnv+"="+kin)
			c.Stdout = os.Stdout
			c.SysProcAttr = &syscall.SysProcAttr{CreationFlags: windows.DETACHED_PROCESS} // без консоли: иначе в задании числился бы и conhost потомка
			if err := c.Start(); err != nil {
				fmt.Println("сбой запуска потомка:", err)
				os.Exit(3)
			}
			if kin == "child" {
				fmt.Println(c.Process.Pid)
			}
		}
		io.Copy(io.Discard, os.Stdin)
		os.Exit(0)
	case "heavy": // как сессия: запускает прожорливую команду, называет её конец и работает дальше
		c := exec.Command(os.Args[0])
		c.Env = append(os.Environ(), kinEnv+"=hog")
		out, err := c.CombinedOutput()
		fmt.Println(err != nil, strings.Contains(string(out), "out of memory"))
		io.Copy(io.Discard, os.Stdin)
		os.Exit(0)
	case "hog": // занимает память, пока дают, но не больше 2 ГБ: без предела проверка не должна уронить компьютер
		for held := [][]byte{}; len(held) < 128; held = append(held, make([]byte, 16<<20)) {
		}
		os.Exit(0)
	case "settler": // называет себя после Settle: номер — того процесса, что остался жить
		if err := Settle(os.Getenv(groupEnv)); err != nil {
			fmt.Println("сбой ухода из задания:", err)
			os.Exit(3)
		}
		fmt.Println(os.Getpid(), os.Getenv(groupEnv) == "")
		fallthrough
	case "child":
		r, w, _ := os.Pipe() // живёт, пока его не снимут
		defer w.Close()
		r.Read(make([]byte, 1))
		os.Exit(0)
	}
}

// jobPids — номера процессов, которые числятся в задании.
func jobPids(t *testing.T, job windows.Handle) map[int]bool {
	var list struct {
		Assigned, InList uint32
		Pids             [64]uintptr
	}
	if err := windows.QueryInformationJobObject(job, windows.JobObjectBasicProcessIdList, uintptr(unsafe.Pointer(&list)), uint32(unsafe.Sizeof(list)), nil); err != nil {
		t.Fatalf("список процессов задания: %v", err)
	}
	in := map[int]bool{}
	for _, p := range list.Pids[:list.InList] {
		in[int(p)] = true
	}
	return in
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

// После «убей» рабочая папка программы свободна сразу: снятие ждёт выхода снятых процессов, а не только «задание пусто» — его система
// сообщает раньше, чем процесс отпустил папку. Источник: замер тикета «keeper uninstall снял машину» — без ожидания выхода папка занята
// 57 раз из 60. Снятие машины удаляет папку флота сразу после «убей» её процессам.
func TestKillFreesFolder(t *testing.T) {
	t.Setenv(kinEnv, "parent")
	for i := range 20 {
		dir := t.TempDir()
		tree, err := NewTree("", "", false)
		if err != nil {
			t.Fatal(err)
		}
		inR, inW, _ := os.Pipe()
		outR, outW, _ := os.Pipe()
		_, wait, err := tree.Start(Program{Argv: []string{os.Args[0]}, Dir: dir, Stdin: inR, Stdout: outW, Stderr: outW})
		inR.Close()
		outW.Close()
		if err != nil {
			tree.End(true)
			t.Fatalf("запуск: %v", err)
		}
		line, _ := bufio.NewReader(outR).ReadString('\n') // потомок запущен
		inW.Close()
		wait() // программа вышла сама: в задании и в папке остался её потомок — его выхода, кроме задания, никто не ждёт
		tree.Kill()
		left := tree.End(true)
		outR.Close()
		if err := os.Remove(dir); left != 0 || err != nil {
			t.Fatalf("круг %d (потомок %q): после снятия осталось %d, папка программы не удалена: %v", i, strings.TrimSpace(line), left, err)
		}
	}
}

// Программа в задании до своего первого шага: она и её первый потомок числятся в задании; «убей» снимает обоих, задание пусто — left 0.
func TestProgramBornInJob(t *testing.T) {
	tree, err := NewTree("", "", false)
	if err != nil {
		t.Fatal(err)
	}
	inR, inW, _ := os.Pipe()
	outR, outW, _ := os.Pipe()
	defer inW.Close()
	defer outR.Close()
	t.Setenv(kinEnv, "parent")
	pid, wait, err := tree.Start(Program{Argv: []string{os.Args[0]}, Stdin: inR, Stdout: outW, Stderr: outW})
	inR.Close()
	outW.Close()
	if err != nil {
		tree.End(true)
		t.Fatalf("запуск: %v", err)
	}
	line, _ := bufio.NewReader(outR).ReadString('\n')
	child, err := strconv.Atoi(strings.TrimSpace(line))
	if err != nil {
		tree.End(true)
		t.Fatalf("программа не назвала потомка: %q", line)
	}
	if in := jobPids(t, tree.job); !in[pid] || !in[child] {
		tree.End(true)
		t.Fatalf("в задании %v; программа %d, её потомок %d — должны числиться оба", in, pid, child)
	}
	tree.Kill()
	wait()
	if left := tree.End(true); left != 0 {
		t.Fatalf("после снятия в задании осталось %d", left)
	}
	for _, p := range []int{pid, child} {
		if gone, err := WaitGone(p, kinLimit); !gone {
			t.Fatalf("после снятия задания процесс %d не вышел: %v", p, err)
		}
	}
}

// Предел памяти: прожорливой команде сессии отказано в памяти, и она кончается с этим словом; программа, которая её запустила, жива, хотя стоит
// в том же задании. Источник: тикет pmx6r0757-w1547 — 28 дек. 2026 одна команда заняла 84 ГБ и уронила посредника вместе с проектом.
func TestHogRefusedAlone(t *testing.T) {
	t.Setenv(ramEnv, strconv.Itoa(256<<20))
	tree, err := NewTree("", "", false)
	if err != nil {
		t.Fatal(err)
	}
	inR, inW, _ := os.Pipe()
	outR, outW, _ := os.Pipe()
	defer outR.Close()
	t.Setenv(kinEnv, "heavy")
	_, wait, err := tree.Start(Program{Argv: []string{os.Args[0]}, Stdin: inR, Stdout: outW, Stderr: outW})
	inR.Close()
	outW.Close()
	if err != nil {
		tree.End(true)
		t.Fatalf("запуск: %v", err)
	}
	line, _ := bufio.NewReader(outR).ReadString('\n')
	inW.Close()
	code, _ := wait()
	tree.End(true)
	if strings.TrimSpace(line) != "true true" || code != 0 {
		t.Fatalf("команда сбилась и назвала память: %q, а должно быть «true true»; код запустившей %d", line, code)
	}
}

// Задание создать нельзя — ErrNoGroup.
func TestNoJobNoGroup(t *testing.T) {
	real := createJob
	defer func() { createJob = real }()
	createJob = func(*windows.SecurityAttributes, *uint16) (windows.Handle, error) {
		return 0, windows.ERROR_ACCESS_DENIED
	}
	if _, err := NewTree("", "", false); !errors.Is(err, ErrNoGroup) {
		t.Fatalf("ошибка %v, а должна быть no_group", err)
	}
}

// Программа в задание не вошла (задания к запуску уже нет) — ErrNoGroup, её процесса нет: она не сделала ни шага.
func TestStartOutsideJobRefused(t *testing.T) {
	tree, err := NewTree("", "", false)
	if err != nil {
		t.Fatal(err)
	}
	windows.CloseHandle(tree.job)
	defer func() { tree.job = 0; tree.close() }()
	before := children(t)
	t.Setenv(kinEnv, "parent")
	null, _ := os.OpenFile(os.DevNull, os.O_RDWR, 0)
	defer null.Close()
	pid, _, err := tree.Start(Program{Argv: []string{os.Args[0]}, Stdin: null, Stdout: null, Stderr: null})
	if !errors.Is(err, ErrNoGroup) {
		killPid(pid)
		t.Fatalf("запуск с негодным заданием: процесс %d, ошибка %v, а должна быть no_group", pid, err)
	}
	for pid := range children(t) {
		if alive, _ := Alive(int(pid)); !before[pid] && alive {
			killPid(int(pid))
			t.Fatalf("после отказа (%v) остался процесс %d", err, pid)
		}
	}
}

// hostTree — программа «как Host» в задании: возврат — её номер, номер обычного потомка, номер потомка-держателя после Settle, ожидание выхода
// и её ввод: закрыт — программа выходит сама.
func hostTree(t *testing.T, tree *Tree) (pid, plain, settler int, wait func() (int, string), stdin *os.File) {
	inR, inW, _ := os.Pipe()
	outR, outW, _ := os.Pipe()
	t.Cleanup(func() { inW.Close(); outR.Close() })
	t.Setenv(kinEnv, "host")
	t.Setenv(groupEnv, "") // группу программе называет запуск (--detach-children) в окружении держателя — после эталона его вернуть
	pid, wait, err := tree.Start(Program{Argv: []string{os.Args[0]}, Stdin: inR, Stdout: outW, Stderr: outW})
	inR.Close()
	outW.Close()
	if err != nil {
		tree.End(true)
		t.Fatalf("запуск: %v", err)
	}
	r := bufio.NewReader(outR)
	first, _ := r.ReadString(0x0A)
	second, _ := r.ReadString(0x0A)
	var clean bool
	if _, err := fmt.Sscan(first+second, &plain, &settler, &clean); err != nil || !clean {
		killPid(settler)
		tree.End(true)
		t.Fatalf("потомки не назвали себя или метка ухода досталась дальше: %q %q", first, second)
	}
	t.Cleanup(func() { killPid(settler) })
	return pid, plain, settler, wait, inW
}

// Задание отпускает (--detach-children): держатель-потомок после Settle жив и в задании не числится, обычный потомок числится; «убей»
// снимает программу и обычного потомка — left 0, держатель живёт. Источник: тикет pmx6r0757-382 — потомок Host держал папку флота после
// снятия Host, потому что задание отпускало всех. Задание выход не разрешает никому: иначе из него выходят и потомки программ
// MSYS (замер тикета pmx6r0757-351: потомок sh из Git for Windows в задании с разрешённым выходом не числится и переживает «убей»).
func TestSettledHolderLeavesJob(t *testing.T) {
	tree, err := NewTree("", "", true)
	if err != nil {
		t.Fatal(err)
	}
	var info windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	err = windows.QueryInformationJobObject(tree.job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info)), nil)
	if err != nil || info.BasicLimitInformation.LimitFlags&(windows.JOB_OBJECT_LIMIT_BREAKAWAY_OK|windows.JOB_OBJECT_LIMIT_SILENT_BREAKAWAY_OK) != 0 {
		tree.End(true)
		t.Fatalf("задание разрешает выход при запуске: признаки %#x, ошибка %v", info.BasicLimitInformation.LimitFlags, err)
	}
	pid, plain, settler, wait, _ := hostTree(t, tree)
	if in := jobPids(t, tree.job); !in[pid] || !in[plain] || in[settler] {
		tree.End(true)
		t.Fatalf("в задании %v; программа %d и обычный потомок %d должны числиться, держатель %d — нет", in, pid, plain, settler)
	}
	tree.Kill()
	wait()
	if left := tree.End(true); left != 0 {
		t.Fatalf("после снятия в задании осталось %d", left)
	}
	if gone, err := WaitGone(plain, kinLimit); !gone {
		t.Fatalf("обычный потомок %d пережил снятие задания: %v", plain, err)
	}
	if alive, err := Alive(settler); !alive {
		t.Fatalf("держатель %d снят вместе с заданием запустившего: %v", settler, err)
	}
}

// Группа не названа (программа без --detach-children): Settle работает как есть — держатель остаётся в задании тем же процессом и снимается
// вместе с ним.
func TestSettleStaysWhenJobForbids(t *testing.T) {
	tree, err := NewTree("", "", false)
	if err != nil {
		t.Fatal(err)
	}
	pid, plain, settler, wait, _ := hostTree(t, tree)
	if in := jobPids(t, tree.job); !in[pid] || !in[plain] || !in[settler] {
		tree.End(true)
		t.Fatalf("в задании %v; программа %d, потомок %d и держатель %d должны числиться все", in, pid, plain, settler)
	}
	tree.Kill()
	wait()
	if left := tree.End(true); left != 0 {
		t.Fatalf("после снятия в задании осталось %d", left)
	}
	if gone, err := WaitGone(settler, kinLimit); !gone {
		t.Fatalf("держатель %d пережил снятие задания, из которого не выходил: %v", settler, err)
	}
}

// Задание отпускает (--detach-children), программа вышла сама: обычный потомок остался — он в left — и живёт после закрытия задания, как на
// Linux: обычный выход Host его потомков не снимает (скрипты shell_run переживают смену сборки Host). Чьё: код.
func TestPlainExitLeavesKin(t *testing.T) {
	tree, err := NewTree("", "", true)
	if err != nil {
		t.Fatal(err)
	}
	_, plain, _, wait, stdin := hostTree(t, tree)
	t.Cleanup(func() { killPid(plain) })
	// второй описатель задания: по нему видно задание после End, а закрытие последнего описателя — в руках эталона
	var job windows.Handle
	me := windows.CurrentProcess()
	if err := windows.DuplicateHandle(me, tree.job, me, &job, 0, false, windows.DUPLICATE_SAME_ACCESS); err != nil {
		tree.End(true)
		t.Fatal(err)
	}
	stdin.Close()
	wait()
	// точного числа эталон не требует: рядом с потомком в задании ещё миг числится conhost вышедшей программы
	if left, in := tree.End(false), jobPids(t, job); left < 1 || !in[plain] {
		windows.TerminateJobObject(job, 1)
		windows.CloseHandle(job)
		t.Fatalf("после обычного выхода осталось %d, в задании %v, а обычный потомок %d должен числиться", left, in, plain)
	}
	var info windows.JOBOBJECT_EXTENDED_LIMIT_INFORMATION
	err = windows.QueryInformationJobObject(job, windows.JobObjectExtendedLimitInformation, uintptr(unsafe.Pointer(&info)), uint32(unsafe.Sizeof(info)), nil)
	windows.CloseHandle(job)
	if err != nil || info.BasicLimitInformation.LimitFlags&windows.JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE != 0 {
		t.Fatalf("задание после обычного выхода всё ещё снимает оставшихся при закрытии: признаки %#x, ошибка %v", info.BasicLimitInformation.LimitFlags, err)
	}
	if alive, err := Alive(plain); !alive {
		t.Fatalf("обычный потомок %d снят закрытием задания: %v", plain, err)
	}
}

// killPid — снять процесс по номеру; его уже нет — делать нечего.
func killPid(pid int) {
	if p, err := os.FindProcess(pid); err == nil {
		p.Kill()
	}
}
