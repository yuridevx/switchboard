package main

// Установка и снятие машины на шве службы ОС: тесты зовут настоящие install и uninstall, служба — подставная.
import (
	"bufio"
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"testing"

	"switchboard/keeper/hold"
	"switchboard/keeper/wire"
)

// fakeService — служба ОС стенда: помнит, что с ней делали, и отказывает там, где велит тест.
type fakeService struct {
	fleet            string
	checkErr, regErr error
	calls            []string
	bin              string
	onRemove         func()
}

func (s *fakeService) Check(*bufio.Reader) error {
	s.calls = append(s.calls, "check")
	if s.bin != "" {
		return errors.New(serviceName(s.fleet) + " уже стоит: сначала keeper uninstall")
	}
	return s.checkErr
}

func (s *fakeService) Register(bin string) error {
	s.calls = append(s.calls, "register")
	if s.regErr == nil {
		s.bin = bin
	}
	return s.regErr
}

func (s *fakeService) Remove() error {
	s.calls = append(s.calls, "remove")
	if s.onRemove != nil {
		s.onRemove()
	}
	s.bin = ""
	return nil
}

const testInvite = "home:i7x2q9:abcdefabcdefabcdefab"

// installStand — поддельный флот, который принимает приглашение и считает приёмы, домашняя папка теста и служба стенда.
type installStand struct {
	f       *fleet
	home    string
	svc     *fakeService
	redeems int
}

func newInstallStand(t *testing.T) *installStand {
	s := &installStand{f: newFleet(t), svc: &fakeService{}}
	root := t.TempDir()
	t.Setenv("USERPROFILE", root)
	t.Setenv("HOME", root)
	s.home = filepath.Join(root, ".switchboard2", "home")
	s.f.redeem = func(in map[string]any) map[string]any {
		s.redeems++
		if in["invite"] != testInvite {
			return map[string]any{"ok": false, "error": "bad_key"}
		}
		return map[string]any{"result": map[string]any{"key": testKey, "addr": "@laptop"}}
	}
	return s
}

// install — настоящая установка: флот из --name, строки stdin, служба стенда.
func (s *installStand) install(named, in string, args ...string) error {
	if args == nil {
		args = []string{"--base", s.f.srv.URL + "/"}
	}
	return install(args, named, bufio.NewReader(strings.NewReader(in)), func(fleet string) service {
		s.svc.fleet = fleet
		return s.svc
	})
}

// Установка: флот — из приглашения, redeem — без пропуска; на диске пропуск, адрес флота, имя машины из ответа и файл keeper; служба
// этого флота получает файл из папки флота. Проверка службы — раньше приёма приглашения.
func TestInstallPreparesMachine(t *testing.T) {
	s := newInstallStand(t)
	if err := s.install("", testInvite+"\n"); err != nil {
		t.Fatal(err)
	}
	if s.f.auth[0] != "" {
		t.Fatalf("redeem ушёл с пропуском: %q", s.f.auth[0])
	}
	if key, fleet := machineKey(s.home); key != testKey || fleet != "home" {
		t.Fatalf("machine.key: %q %q", key, fleet)
	}
	c, _ := readConf(s.home)
	if c.Base != s.f.srv.URL || c.Machine != "laptop" {
		t.Fatalf("keeper.json: %+v", c)
	}
	bin := filepath.Join(s.home, exe("keeper"))
	if s.svc.bin != bin || !fileExists(bin) || s.svc.fleet != "home" || strings.Join(s.svc.calls, " ") != "check register" {
		t.Fatalf("служба: файл %s, флот %s, вызовы %v", s.svc.bin, s.svc.fleet, s.svc.calls)
	}
	if serviceName("home") != "switchboard2-keeper-home" || strings.Join(runArgs("home"), " ") != "run --name home" {
		t.Fatalf("служба: %s %v", serviceName("home"), runArgs("home"))
	}
}

// Отказ приглашению, приглашение не машины, приглашение чужого флота — словом; на диске ничего, служба не заведена.
func TestInstallRefusals(t *testing.T) {
	s := newInstallStand(t)
	accept := s.f.redeem
	s.f.redeem = func(map[string]any) map[string]any {
		return map[string]any{"ok": false, "error": "bad_key", "why": "приглашение истекло"}
	}
	if err := s.install("", testInvite+"\n"); err == nil || !strings.Contains(err.Error(), "bad_key") {
		t.Fatalf("отказ флота: %v", err)
	}
	s.f.redeem = func(map[string]any) map[string]any {
		return map[string]any{"result": map[string]any{"key": testKey, "addr": "pult~a@b.c"}}
	}
	if err := s.install("", testInvite+"\n"); err == nil || !strings.Contains(err.Error(), "не машины") {
		t.Fatalf("приглашение устройства: %v", err)
	}
	s.f.redeem = accept
	if err := s.install("", "просто строка\n"); err == nil || !strings.Contains(err.Error(), "флот:номер:секрет") {
		t.Fatalf("не приглашение: %v", err)
	}
	if err := s.install("", testInvite+"\n", "--base", "ftp://x"); err == nil {
		t.Fatal("адрес флота не https")
	}
	if err := s.install("work", testInvite+"\n"); err == nil || !strings.Contains(err.Error(), "--name work") {
		t.Fatalf("чужой флот: %v", err)
	}
	if fileExists(s.home) || s.svc.bin != "" || s.redeems != 0 {
		t.Fatalf("отказ оставил след: папка %v, служба %q, приёмов приглашения %d", fileExists(s.home), s.svc.bin, s.redeems)
	}
}

// Служба не годится — прав нет, имя занято: отказ словом до приёма приглашения. Флот приёма не получил, на диске ничего нового.
func TestInstallChecksServiceBeforeInvite(t *testing.T) {
	for _, why := range []string{"менеджер служб недоступен — службу ставит администратор", "switchboard2-keeper-home уже стоит: сначала keeper uninstall"} {
		s := newInstallStand(t)
		s.svc.checkErr = errors.New(why)
		if err := s.install("", testInvite+"\n"); err == nil || !strings.Contains(err.Error(), why) {
			t.Fatalf("отказ службы: %v", err)
		}
		if s.redeems != 0 || fileExists(s.home) || strings.Join(s.svc.calls, " ") != "check" {
			t.Fatalf("%s: приёмов приглашения %d, папка флота %v, вызовы службы %v", why, s.redeems, fileExists(s.home), s.svc.calls)
		}
	}
}

// Служба не зарегистрировалась после приёма приглашения: пропуск, keeper.json и файл keeper этого запуска убраны, причина — словом.
func TestInstallUndoesWhenServiceFails(t *testing.T) {
	s := newInstallStand(t)
	s.svc.regErr = errors.New("служба не стартовала: 1069")
	err := s.install("", testInvite+"\n")
	if err == nil || !strings.Contains(err.Error(), "1069") || !strings.Contains(err.Error(), "приглашение погашено") {
		t.Fatalf("отказ: %v", err)
	}
	if s.redeems != 1 || fileExists(s.home) {
		left, _ := filepath.Glob(filepath.Join(s.home, "*"))
		t.Fatalf("приёмов приглашения %d, осталось на диске: %v", s.redeems, left)
	}
}

// Повтор установки поверх стоящей службы — отказ: второе приглашение не погашено, файлы первой установки целы.
func TestInstallOverLiveServiceRefuses(t *testing.T) {
	s := newInstallStand(t)
	if err := s.install("", testInvite+"\n"); err != nil {
		t.Fatal(err)
	}
	err := s.install("", testInvite+"\n")
	if err == nil || !strings.Contains(err.Error(), "уже стоит") {
		t.Fatalf("повтор: %v", err)
	}
	if key, _ := machineKey(s.home); s.redeems != 1 || key != testKey || !fileExists(filepath.Join(s.home, exe("keeper"))) {
		t.Fatalf("приёмов приглашения %d, пропуск %q", s.redeems, key)
	}
}

// Разбор --name и выбор папки флота: имя с путём — отказ; папка — из SB_HOME, иначе ~/.switchboard2/<флот>; без имени и SB_HOME — отказ.
func TestNameAndHome(t *testing.T) {
	for _, c := range []struct {
		args        []string
		fleet, rest string
		bad         bool
	}{
		{[]string{"--name", "home"}, "home", "", false},
		{[]string{"--base", "https://x", "--name", "work", "y"}, "work", "--base https://x y", false},
		{[]string{"a"}, "", "a", false},
		{[]string{"--name"}, "", "", true},
		{[]string{"--name", "../x"}, "", "", true},
		{[]string{"--name", `a\b`}, "", "", true},
		{[]string{"--name", ".x"}, "", "", true},
	} {
		fleet, rest, err := takeName(c.args)
		if (err != nil) != c.bad || fleet != c.fleet || strings.Join(rest, " ") != c.rest {
			t.Fatalf("%v: флот %q, остаток %v, отказ %v", c.args, fleet, rest, err)
		}
	}
	root := t.TempDir()
	t.Setenv("USERPROFILE", root)
	t.Setenv("HOME", root)
	if h, err := homeDir("work"); err != nil || h != filepath.Join(root, ".switchboard2", "work") {
		t.Fatalf("папка флота: %s %v", h, err)
	}
	if _, err := homeDir(""); err == nil {
		t.Fatal("без имени флота папка выбрана")
	}
	t.Setenv("SB_HOME", filepath.Join(root, "x"))
	if h, err := homeDir(""); err != nil || h != filepath.Join(root, "x") {
		t.Fatalf("SB_HOME: %s %v", h, err)
	}
}

// oldRecord — запись о процессе, как её писал держатель прежнего протокола: ни номера протокола, ни метки загрузки, ни замка.
func oldRecord(t *testing.T, home, id string, pid int) string {
	file := filepath.Join(home, "procs", id+".json")
	os.MkdirAll(filepath.Dir(file), 0o700)
	text := fmt.Sprintf(`{"id":%q,"owner":"host","pid":%d,"holder":%d,"port":1,"key":"k"}`, id, pid, pid)
	if err := os.WriteFile(file, []byte(text), 0o600); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { os.Remove(file) }) // раньше уборки стенда: она снимает процессы записей, а в этой может стоять сам тест
	return file
}

// deadPid — номер процесса, который уже вышел.
func deadPid(t *testing.T) int {
	cmd := exec.Command(self(), "version")
	if err := cmd.Run(); err != nil {
		t.Fatal(err)
	}
	return cmd.Process.Pid
}

// Снятие машины с живыми Host и сессией: служба убрана первой, процессов флота 0, папки флота нет; вывод называет цену — данные Host.
// Запись прежнего протокола, чей процесс вышел, снятию не мешает.
func TestUninstallRemovesMachine(t *testing.T) {
	s := newStand(t)
	t.Setenv("SB_HOME", s.home)
	s.f.setPlan(s.f.hostPlan(1, "session", nil))
	k := s.start()
	s.until("Host с сессией запущен", func() bool { return running(k, 1)() && s.f.saidHas("session") })
	oldRecord(t, s.home, "stale", deadPid(t))
	held := heldFiles(s.home)
	svc := &fakeService{onRemove: k.Stop} // остановка службы: Keeper вышел, Host и сессия живут у держателей
	var out bytes.Buffer
	if err := uninstall("home", svc, &out); err != nil {
		t.Fatal(err)
	}
	if len(held) != 3 || !strings.Contains(out.String(), "остановлено 2") || !strings.Contains(out.String(), "данными Host") {
		t.Fatalf("записей до снятия %d, вывод: %s", len(held), out.String())
	}
	// флот получил уход машины её пропуском: отзыв своего номера; секрет пропуска — только заголовком, в теле и в выводе его нет
	kid, secret := strings.Split(testKey, ":")[1], strings.Split(testKey, ":")[2]
	if len(s.f.revokes) != 1 || s.f.revokes[0]["auth"] != "Bearer "+testKey || s.f.revokes[0]["body"].(map[string]any)["kid"] != kid {
		t.Fatalf("отзывы пропуска у флота: %v", s.f.revokes)
	}
	if body, _ := json.Marshal(s.f.revokes[0]["body"]); strings.Contains(string(body), secret) || strings.Contains(out.String(), secret) {
		t.Fatalf("секрет пропуска вне заголовка: тело %s, вывод %s", body, out.String())
	}
	if !strings.Contains(out.String(), "машина win ушла из списка флота: пропуск "+kid+" отозван") {
		t.Fatalf("вывод не называет уход из списка: %s", out.String())
	}
	for _, h := range held {
		if h.ID != "stale" && (hold.Alive(h.Pid) || hold.Alive(h.Holder)) {
			t.Fatalf("процесс флота %s жив после снятия: pid %d, держатель %d", h.ID, h.Pid, h.Holder)
		}
	}
	if fileExists(s.home) {
		t.Fatal("папка флота осталась после снятия")
	}
}

// Живой процесс под записью прежнего протокола — отказ, который называет запись и pid; папка цела, и повтор отказывает так же. Процесс
// вышел — та же запись не мешает: повтор команды идёт путём «службы нет, папка есть» и доводит снятие.
func TestUninstallRefusesThenFinishes(t *testing.T) {
	s := newStand(t)
	t.Setenv("SB_HOME", s.home)
	oldRecord(t, s.home, "sess-old", os.Getpid())
	svc := &fakeService{}
	var out bytes.Buffer
	for i := 0; i < 2; i++ {
		err := uninstall("home", svc, &out)
		if err == nil || !strings.Contains(err.Error(), "id sess-old") || !strings.Contains(err.Error(), "прежнего протокола") || !strings.Contains(err.Error(), "pid "+strconv.Itoa(os.Getpid())) {
			t.Fatalf("отказ %d: %v", i+1, err)
		}
		if !fileExists(filepath.Join(s.home, "machine.key")) {
			t.Fatal("отказ снятия тронул папку флота")
		}
	}
	oldRecord(t, s.home, "sess-old", deadPid(t))
	if err := uninstall("home", svc, &out); err != nil {
		t.Fatal(err)
	}
	if fileExists(s.home) || strings.Join(svc.calls, " ") != "remove remove remove" {
		t.Fatalf("после повтора: папка %v, вызовы службы %v", fileExists(s.home), svc.calls)
	}
}

// Флот отказал уходу машины или недоступен: снятие дошло до конца — папки нет, ошибки нет; вывод называет машину, номер её пропуска,
// причину как есть и чем её убрать. Повтора нет: запрос один. Пропуск уже отозван (bad_key) — машины в списке нет, вывод так и говорит.
func TestUninstallFinishesWhenFleetRefuses(t *testing.T) {
	kid := strings.Split(testKey, ":")[1]
	for _, c := range []struct {
		name  string
		reply map[string]any
		down  bool
		asks  int
		want  []string
	}{
		{"флот отказал", map[string]any{"ok": false, "error": "forbidden", "why": "чужой пропуск отзывает админ флота"}, false, 1,
			[]string{"машина win осталась в списке флота", "forbidden чужой пропуск отзывает админ флота", "revoke {kid: \"" + kid + "\"}"}},
		{"флот недоступен", nil, true, 0, []string{"машина win осталась в списке флота", "revoke {kid: \"" + kid + "\"}"}},
		{"пропуск уже отозван", map[string]any{"ok": false, "error": "bad_key"}, false, 1, []string{"пропуск " + kid + " машины win уже отозван"}},
	} {
		s := newStand(t)
		t.Setenv("SB_HOME", s.home)
		s.f.revoke = c.reply
		if c.down {
			s.f.srv.Close()
		}
		var out bytes.Buffer
		if err := uninstall("home", &fakeService{}, &out); err != nil {
			t.Fatalf("%s: снятие остановилось: %v", c.name, err)
		}
		if fileExists(s.home) || len(s.f.revokes) != c.asks {
			t.Fatalf("%s: папка флота %v, запросов ухода %d", c.name, fileExists(s.home), len(s.f.revokes))
		}
		for _, w := range c.want {
			if !strings.Contains(out.String(), w) {
				t.Fatalf("%s: в выводе нет %q: %s", c.name, w, out.String())
			}
		}
		if strings.Contains(out.String(), strings.Split(testKey, ":")[2]) || (c.name != "пропуск уже отозван" && strings.Contains(out.String(), "ушла из списка")) {
			t.Fatalf("%s: вывод: %s", c.name, out.String())
		}
	}
}

// Держатель нынешнего договора убит, а его процесс жив: отказ с id и pid, запись и папка на месте.
func TestUninstallRefusesOnOrphanProcess(t *testing.T) {
	s := newStand(t)
	t.Setenv("SB_HOME", s.home)
	b, _ := json.Marshal(wire.WireProcRecord{Proto: wire.WireHoldProto, Id: "orphan", Owner: "host", Pid: int64(os.Getpid()), Holder: int64(deadPid(t)), Boot: hold.Boot(), Start: 1})
	file := filepath.Join(s.home, "procs", "orphan.json")
	os.MkdirAll(filepath.Dir(file), 0o700)
	os.WriteFile(file, b, 0o600)
	t.Cleanup(func() { os.Remove(file) }) // раньше уборки стенда: она снимает процессы записей, а в этой — сам тест
	err := uninstall("home", &fakeService{}, &bytes.Buffer{})
	if err == nil || !strings.Contains(err.Error(), "id orphan") || !strings.Contains(err.Error(), "pid "+strconv.Itoa(os.Getpid())) {
		t.Fatalf("отказ: %v", err)
	}
	if !fileExists(file) {
		t.Fatal("отказ убрал запись: повтор снял бы папку при живом процессе")
	}
}

// Папка из SB_HOME — другого флота: снятие и установка отказывают до службы и до приёма приглашения, папка цела.
func TestForeignHomeIsRefused(t *testing.T) {
	s := newStand(t) // пропуск стенда — флота home
	t.Setenv("SB_HOME", s.home)
	svc := &fakeService{}
	if err := uninstall("test", svc, &bytes.Buffer{}); err == nil || !strings.Contains(err.Error(), "SB_HOME") {
		t.Fatalf("снятие: %v", err)
	}
	redeems := 0
	s.f.redeem = func(map[string]any) map[string]any { redeems++; return map[string]any{"ok": false, "error": "x"} }
	err := install([]string{"--base", s.f.srv.URL}, "", bufio.NewReader(strings.NewReader("test:i7x2q9:abcdefabcdefabcdefab\n")), func(string) service { return svc })
	if err == nil || !strings.Contains(err.Error(), "SB_HOME") {
		t.Fatalf("установка: %v", err)
	}
	if key, fleet := machineKey(s.home); len(svc.calls) != 0 || redeems != 0 || key != testKey || fleet != "home" {
		t.Fatalf("вызовы службы %v, приёмов приглашения %d, пропуск флота %q", svc.calls, redeems, fleet)
	}
}
