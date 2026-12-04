//go:build windows

package hold

import (
	"os"
	"os/exec"
	"strings"
	"syscall"
	"testing"
	"unsafe"

	"golang.org/x/sys/windows"
)

// Эталон трёх ответов ОС о процессе. Свойство: «жив», «вышел или номера нет» и «ОС не ответила» — три разных исхода; третий не выдаётся
// ни за один из первых двух, слово и код ошибки ОС идут вызывающему. Источник: ложный отказ смены части на дев-флоте — Keeper прочитал
// отказ ОС открыть процесс как «процесс жив» (тикет потока 3 о WaitGone на Windows).
func TestProcessThreeAnswers(t *testing.T) {
	start := func(access string) *exec.Cmd {
		cmd := exec.Command(os.Args[0])
		cmd.Env = append(os.Environ(), kinEnv+"=child")
		if access != "" {
			sd, err := windows.SecurityDescriptorFromString(access)
			if err != nil {
				t.Fatal(err)
			}
			cmd.SysProcAttr = &syscall.SysProcAttr{ProcessAttributes: &syscall.SecurityAttributes{Length: uint32(unsafe.Sizeof(syscall.SecurityAttributes{})), SecurityDescriptor: uintptr(unsafe.Pointer(sd))}}
		}
		if err := cmd.Start(); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { cmd.Process.Kill(); cmd.Wait() })
		return cmd
	}

	live := start("")
	pid := live.Process.Pid
	if alive, err := Alive(pid); !alive || err != nil {
		t.Fatalf("живой процесс: жив %v, ошибка %v", alive, err)
	}
	if gone, err := WaitGone(pid, 0); gone || err != nil {
		t.Fatalf("живой процесс: вышел %v, ошибка %v", gone, err)
	}
	live.Process.Kill()
	// вышел, а номер держит описатель теста: выход — сигнал описателя процесса
	if gone, err := WaitGone(pid, kinLimit); !gone || err != nil {
		t.Fatalf("снятый процесс с открытым описателем: вышел %v, ошибка %v", gone, err)
	}
	if alive, err := Alive(pid); alive || err != nil {
		t.Fatalf("снятый процесс с открытым описателем: жив %v, ошибка %v", alive, err)
	}
	live.Wait() // описатель закрыт: номера у ОС больше нет
	if gone, err := WaitGone(pid, 0); !gone || err != nil {
		t.Fatalf("номера нет: вышел %v, ошибка %v", gone, err)
	}

	// Процесс с пустым списком доступа: открыть его по номеру ОС не даёт никому — жив он или вышел, она не отвечает. Мимо списка доступа
	// пускает только привилегия отладки: у теста она снята.
	dropDebug(t)
	shut := start("D:P")
	pid = shut.Process.Pid
	alive, err := Alive(pid)
	if alive || err == nil || !strings.Contains(err.Error(), "код ОС 5") {
		t.Fatalf("закрытый процесс: жив %v, ошибка %v — ждали отказ ОС с кодом 5", alive, err)
	}
	gone, err := WaitGone(pid, kinLimit)
	if gone || err == nil || !strings.Contains(err.Error(), "OpenProcess") {
		t.Fatalf("закрытый процесс: вышел %v, ошибка %v — ждали отказ ОС", gone, err)
	}
}

// dropDebug — снять с процесса теста привилегию отладки: с ней ОС открывает любой процесс мимо его списка доступа.
func dropDebug(t *testing.T) {
	var tok windows.Token
	if err := windows.OpenProcessToken(windows.CurrentProcess(), windows.TOKEN_ADJUST_PRIVILEGES|windows.TOKEN_QUERY, &tok); err != nil {
		t.Fatal(err)
	}
	defer tok.Close()
	p := windows.Tokenprivileges{PrivilegeCount: 1}
	p.Privileges[0].Attributes = windows.SE_PRIVILEGE_REMOVED
	if err := windows.LookupPrivilegeValue(nil, windows.StringToUTF16Ptr("SeDebugPrivilege"), &p.Privileges[0].Luid); err != nil {
		t.Fatal(err)
	}
	windows.AdjustTokenPrivileges(tok, false, &p, 0, nil, nil) // привилегии нет — снимать нечего
}
