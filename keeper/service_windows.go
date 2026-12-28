package main

// Служба Windows этого флота — единственная установка на Windows: под текущим пользователем (пароль — второй строкой stdin), автостарт
// без входа, восстановление службы поднимает keeper после любого выхода, и после подмены себя. Ставит администратор. До приёма приглашения
// проверяется всё, что проверяется без изменений: пароль (входом ОС), доступ к менеджеру служб, свободное имя.
import (
	"bufio"
	"errors"
	"fmt"
	"os"
	"os/user"
	"path/filepath"
	"strings"
	"time"
	"unsafe"

	"golang.org/x/sys/windows"
	"golang.org/x/sys/windows/svc"
	"golang.org/x/sys/windows/svc/mgr"
)

// uninstallWait — остановка службы при uninstall.
const uninstallWait = 3 * time.Minute

// handler — keeper как служба Windows: Stop и Shutdown — штатная остановка; подмена себя — выход с кодом, восстановление службы поднимает новый файл.
type handler struct{ fleet string }

func (h handler) Execute(_ []string, r <-chan svc.ChangeRequest, s chan<- svc.Status) (bool, uint32) {
	s <- svc.Status{State: svc.StartPending}
	k, err := startKeeper(h.fleet, Options{})
	if err != nil {
		return true, 1
	}
	s <- svc.Status{State: svc.Running, Accepts: svc.AcceptStop | svc.AcceptShutdown}
	for {
		select {
		case <-k.Done():
			return true, exitUpdated
		case c := <-r:
			switch c.Cmd {
			case svc.Interrogate:
				s <- c.CurrentStatus
			case svc.Stop, svc.Shutdown:
				s <- svc.Status{State: svc.StopPending}
				k.Stop()
				return false, 0
			}
		}
	}
}

func asService() bool { ok, _ := svc.IsWindowsService(); return ok }

func runService(fleet string) int {
	if err := svc.Run(serviceName(fleet), handler{fleet}); err != nil {
		return 1
	}
	return 0
}

// grantServiceLogon — право «вход в качестве службы» пользователю: без него служба под пользователем не стартует (1069).
func grantServiceLogon(sid *windows.SID) error {
	advapi := windows.NewLazySystemDLL("advapi32.dll")
	var attrs [6]uintptr // LSA_OBJECT_ATTRIBUTES, нули; Length — первым полем
	attrs[0] = unsafe.Sizeof(attrs)
	var policy uintptr
	const createAccount, lookupNames = 0x10, 0x800
	if st, _, _ := advapi.NewProc("LsaOpenPolicy").Call(0, uintptr(unsafe.Pointer(&attrs)), createAccount|lookupNames, uintptr(unsafe.Pointer(&policy))); st != 0 {
		return fmt.Errorf("LsaOpenPolicy: %w", windows.NTStatus(st).Errno())
	}
	defer advapi.NewProc("LsaClose").Call(policy)
	name, _ := windows.UTF16FromString("SeServiceLogonRight")
	right := struct {
		Length, MaximumLength uint16
		Buffer                *uint16
	}{uint16((len(name) - 1) * 2), uint16(len(name) * 2), &name[0]}
	if st, _, _ := advapi.NewProc("LsaAddAccountRights").Call(policy, uintptr(unsafe.Pointer(sid)), uintptr(unsafe.Pointer(&right)), 1); st != 0 {
		return fmt.Errorf("LsaAddAccountRights: %w", windows.NTStatus(st).Errno())
	}
	return nil
}

// osShut — учётная запись службы заперта неверными паролями: отказ входа Windows не повторяет ни при каких действиях восстановления, и машина
// осталась бы без Keeper (home-desktop, 28 дек.; проба на Windows Server). Не заперта или Windows о ней не сказала — пусто.
func osShut() string {
	name, _ := windows.UTF16PtrFromString(os.Getenv("USERNAME"))
	var buf *byte
	if windows.NetUserGetInfo(nil, name, 1, &buf) != nil {
		return ""
	}
	defer windows.NetApiBufferFree(buf)
	// USER_INFO_1 на 64 битах: имя, пароль, его возраст с правами, папка и слова — пять мест, дальше флаги; 0x10 — UF_LOCKOUT
	if (*[11]uint32)(unsafe.Pointer(buf))[10]&0x10 == 0 {
		return ""
	}
	return "учётная запись " + os.Getenv("USERNAME") + " заперта Windows: служба обратно не поднялась бы"
}

type winService struct {
	fleet    string
	user     *user.User
	password string
}

func osService(fleet string) service { return &winService{fleet: fleet} }

// open — служба этого имени; nil без ошибки — такой службы нет. Любой другой отказ менеджера служб — ошибка, а не «имя свободно».
func open(m *mgr.Mgr, name string) (*mgr.Service, error) {
	s, err := m.OpenService(name)
	if errors.Is(err, windows.ERROR_SERVICE_DOES_NOT_EXIST) {
		return nil, nil
	}
	if err != nil {
		return nil, fmt.Errorf("служба %s не открыта: %w", name, err)
	}
	return s, nil
}

// checkPassword — пароль пользователя верен: вход ОС (LogonUser, сетевой вход — особых прав пользователю не нужно). Неверный пароль
// иначе всплыл бы отказом старта службы — уже после приёма приглашения.
func checkPassword(username, password string) error {
	domain, name := ".", username
	if d, n, ok := strings.Cut(username, `\`); ok {
		domain, name = d, n
	}
	n16, _ := windows.UTF16PtrFromString(name)
	d16, _ := windows.UTF16PtrFromString(domain)
	p16, err := windows.UTF16PtrFromString(password)
	if err != nil {
		return err
	}
	const logonNetwork, providerDefault = 3, 0
	var token windows.Token
	ok, _, e := windows.NewLazySystemDLL("advapi32.dll").NewProc("LogonUserW").Call(uintptr(unsafe.Pointer(n16)), uintptr(unsafe.Pointer(d16)),
		uintptr(unsafe.Pointer(p16)), logonNetwork, providerDefault, uintptr(unsafe.Pointer(&token)))
	if ok == 0 {
		return fmt.Errorf("пароль пользователя %s не принят ОС: %v", username, e)
	}
	token.Close()
	return nil
}

func (w *winService) Check(in *bufio.Reader) error {
	m, err := mgr.Connect()
	if err != nil {
		return fmt.Errorf("менеджер служб недоступен — службу ставит администратор: %w", err)
	}
	defer m.Disconnect()
	s, err := open(m, serviceName(w.fleet))
	if err != nil {
		return err
	}
	if s != nil {
		s.Close()
		return fmt.Errorf("%s уже стоит: сначала keeper uninstall", serviceName(w.fleet))
	}
	w.password, _ = readLine(in)
	if w.password == "" {
		return errors.New("пароль пользователя для службы — второй строкой stdin")
	}
	if w.user, err = user.Current(); err != nil {
		return err
	}
	return checkPassword(w.user.Username, w.password)
}

func (w *winService) Register(bin string) error {
	sid, err := windows.StringToSid(w.user.Uid)
	if err == nil {
		err = grantServiceLogon(sid)
	}
	if err != nil {
		return err
	}
	m, err := mgr.Connect()
	if err != nil {
		return err
	}
	defer m.Disconnect()
	s, err := m.CreateService(serviceName(w.fleet), bin, mgr.Config{DisplayName: "Switchboard keeper " + w.fleet, StartType: mgr.StartAutomatic,
		ServiceStartName: w.user.Username, Password: w.password, Description: "Switchboard keeper: исполняет план машины"}, runArgs(w.fleet)...)
	if err != nil {
		return err
	}
	defer s.Close()
	// одно действие — оно же для каждого следующего сбоя; вышла с кодом — подмена себя или сбой: запустить снова
	if err = s.SetRecoveryActions([]mgr.RecoveryAction{{Type: mgr.ServiceRestart, Delay: time.Second}}, 0); err == nil {
		if err = s.SetRecoveryActionsOnNonCrashFailures(true); err == nil {
			err = s.Start()
		}
	}
	if err != nil {
		s.Delete() // от несостоявшейся службы в ОС ничего не остаётся; причина отказа — первая
	}
	return err
}

// Clean — задания программ система убирает вместе с ними.
func (w *winService) Clean() error { return nil }

func (w *winService) Remove() error {
	name := serviceName(w.fleet)
	m, err := mgr.Connect()
	if err != nil {
		return fmt.Errorf("менеджер служб недоступен — службу снимает администратор: %w", err)
	}
	defer m.Disconnect()
	s, err := open(m, name)
	if s == nil {
		return err
	}
	defer s.Close()
	st, err := s.Query()
	if err != nil {
		return err
	}
	if st.State != svc.Stopped {
		if st, err = s.Control(svc.Stop); err != nil {
			return fmt.Errorf("служба %s не приняла остановку: %w", name, err)
		}
		for end := time.Now().Add(uninstallWait); st.State != svc.Stopped; time.Sleep(time.Second) {
			if time.Now().After(end) {
				return fmt.Errorf("служба %s не остановилась за %v", name, uninstallWait)
			}
			if st, err = s.Query(); err != nil {
				return err
			}
		}
	}
	return s.Delete()
}

// removeHome — папка флота удалена целиком. Работающий файл Windows удалить не даёт, а переименовать даёт: свой файл из папки флота
// переносится рядом с ней (тот же том), ОС получает его на удаление при перезагрузке, и папка удаляется. left — где он лежит.
func removeHome(home, fleet string) (left string, err error) {
	me, err := os.Executable()
	if err != nil {
		return "", err
	}
	home = filepath.Clean(home)
	if left, err = moveOut(me, home, fleet); err != nil {
		return "", err
	}
	if left != "" {
		p, _ := windows.UTF16PtrFromString(left)
		if err := windows.MoveFileEx(p, nil, windows.MOVEFILE_DELAY_UNTIL_REBOOT); err != nil {
			return left, fmt.Errorf("работающий файл keeper перенесён в %s, а ОС на удаление его не приняла (%v): папка флота не тронута — повтори команду этим файлом, после удали его руками", left, err)
		}
	}
	if err := os.RemoveAll(home); err != nil {
		if left != "" {
			return left, fmt.Errorf("%w; работающий файл keeper перенесён в %s (ОС удалит его при перезагрузке) — повтори команду им", err, left)
		}
		return "", err
	}
	return left, nil
}

// moveOut — работающий файл me, если он лежит в папке флота, перенесён рядом с ней; прежний такой файл заменяется. Имена Windows
// сравниваются без регистра.
func moveOut(me, home, fleet string) (string, error) {
	if rel, err := filepath.Rel(strings.ToLower(home), strings.ToLower(me)); err != nil || strings.HasPrefix(rel, "..") || filepath.IsAbs(rel) {
		return "", nil
	}
	left := filepath.Join(filepath.Dir(home), serviceName(fleet)+".removed.exe")
	if err := os.Rename(me, left); err != nil {
		return "", fmt.Errorf("работающий файл keeper не вынесен из папки флота: %w", err)
	}
	return left, nil
}
