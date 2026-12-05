package hold

import (
	"bytes"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"syscall"
	"time"

	"golang.org/x/sys/unix"
)

// Tree — группа ОС программы: cgroup v2 p/<имя> под группой службы. Программа рождается сразу в ней; держатель умер — программа получает
// SIGKILL. Контроллеры в группе не включаются.
type Tree struct {
	dir  string
	fd   *os.File // папка группы: с её описателем программа рождается сразу в группе
	pgid int      // группа процессов программы: её снимает обычный выход
}

// groupEnv — переменная, которой Keeper называет держателю папку группы службы.
const groupEnv = "SB_CGROUP"

// Settle — держатель переносит себя в общую группу держателей под группой службы: иначе он остался бы в группе того, кто его запустил, и
// погиб бы вместе с ней.
func Settle(base string) error {
	if base == "" {
		return noGroup("нет SB_CGROUP — папки группы службы")
	}
	dir := filepath.Join(base, "holders")
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return noGroup(err)
	}
	return put(filepath.Join(dir, "cgroup.procs"), strconv.Itoa(os.Getpid()))
}

// put — запись в файл группы; файла нет — папка не группа ОС.
func put(file, text string) error {
	f, err := os.OpenFile(file, os.O_WRONLY, 0)
	if err != nil {
		return noGroup(err)
	}
	defer f.Close()
	if _, err := f.WriteString(text); err != nil {
		return noGroup(err)
	}
	return nil
}

// NewTree — группа name под группой службы base для ещё не запущенной программы.
func NewTree(base, name string, _ bool) (*Tree, error) {
	if base == "" {
		return nil, noGroup("нет SB_CGROUP — папки группы службы")
	}
	dir := filepath.Join(base, "p", name)
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, noGroup(err)
	}
	fd, err := os.Open(dir)
	if err != nil {
		return nil, noGroup(err)
	}
	return &Tree{dir: dir, fd: fd}, nil
}

// Start — программа в группе с первого шага; возврат — её номер и ожидание выхода: код или имя сигнала. Группы к запуску уже нет (её убрали
// как пустую) — ErrNoGroup.
func (t *Tree) Start(p Program) (int, func() (int, string), error) {
	path, err := exec.LookPath(p.Argv[0])
	if err != nil {
		return 0, nil, err
	}
	std := []*os.File{p.Stdin, p.Stdout, p.Stderr}
	proc, err := os.StartProcess(path, p.Argv, &os.ProcAttr{Dir: p.Dir, Env: p.Env, Files: std,
		Sys: &syscall.SysProcAttr{Setpgid: true, Pdeathsig: syscall.SIGKILL, UseCgroupFD: true, CgroupFD: int(t.fd.Fd())}})
	if err != nil {
		if _, gone := os.Stat(filepath.Join(t.dir, "cgroup.procs")); gone != nil {
			return 0, nil, noGroup(err)
		}
		return 0, nil, err
	}
	t.pgid = proc.Pid
	return proc.Pid, func() (int, string) {
		s, err := proc.Wait()
		if err != nil {
			return -1, ""
		}
		if ws, ok := s.Sys().(syscall.WaitStatus); ok && ws.Signaled() {
			return -1, unix.SignalName(ws.Signal())
		}
		return s.ExitCode(), ""
	}, nil
}

// Kill — снять группу целиком действием системы.
func (t *Tree) Kill() { put(filepath.Join(t.dir, "cgroup.kill"), "1") }

// await — ждать от системы одно из слов в событиях группы (с подгруппами) не дольше d.
func (t *Tree) await(d time.Duration, words ...string) {
	f, err := os.Open(filepath.Join(t.dir, "cgroup.events"))
	if err != nil {
		return
	}
	defer f.Close()
	limit := time.Now().Add(d)
	b := make([]byte, 256)
	for {
		n, _ := f.ReadAt(b, 0)
		for _, w := range words {
			if bytes.Contains(b[:n], []byte(w)) {
				return
			}
		}
		if time.Until(limit) <= 0 {
			return
		}
		// файл событий группы будит ожидание при каждой перемене
		unix.Poll([]unix.PollFd{{Fd: int32(f.Fd()), Events: unix.POLLPRI}}, int(time.Until(limit).Milliseconds())+1)
	}
}

// empty — ждать от системы «группа пуста» не дольше d; возврат — сколько процессов осталось.
func (t *Tree) empty(d time.Duration) int {
	t.await(d, "populated 0")
	return len(t.members())
}

// reap — обычный выход программы: снята её группа процессов; возврат — сколько процессов группы ОС вне её, они живут дальше.
// Счёт идёт на замороженной группе: SIGKILL приходит процессу не сразу, и снятый самой программой перед выходом потомок ещё числится в
// группе. «Заморожена» система отвечает, когда каждый процесс прошёл точку сигналов: получившие SIGKILL вышли, остальные стоят.
func (t *Tree) reap() (left int) {
	if t.pgid > 0 {
		syscall.Kill(-t.pgid, syscall.SIGKILL)
	}
	freeze := filepath.Join(t.dir, "cgroup.freeze")
	if put(freeze, "1") == nil {
		t.await(emptyWait, "populated 0", "frozen 1")
		defer put(freeze, "0")
	}
	for _, pid := range t.members() {
		// /proc/<pid>/stat: «pid (имя) состояние родитель группа …» — имя может нести скобки и пробелы, поля считаются от последней скобки
		b, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/stat")
		f := strings.Fields(string(b[bytes.LastIndexByte(b, ')')+1:]))
		if err == nil && len(f) > 2 && f[2] != strconv.Itoa(t.pgid) {
			left++
		}
	}
	return left
}

// members — процессы группы и её подгрупп.
func (t *Tree) members() (pids []int) {
	filepath.WalkDir(t.dir, func(path string, d fs.DirEntry, err error) error {
		if err == nil && d.Name() == "cgroup.procs" {
			b, _ := os.ReadFile(path)
			for _, s := range strings.Fields(string(b)) {
				if pid, err := strconv.Atoi(s); err == nil {
					pids = append(pids, pid)
				}
			}
		}
		return nil
	})
	return pids
}

// close — группа убрана, если пуста: непустую уберёт Keeper при старте, когда её процессы выйдут.
func (t *Tree) close() {
	t.fd.Close()
	os.Remove(t.dir)
}

// Detached — держатель живёт без того, кто его запустил: своя сессия.
func Detached(cmd *exec.Cmd) { cmd.SysProcAttr = &syscall.SysProcAttr{Setsid: true} }
