package main

// sb secret — сейф с машины: list, put, run, rm. Тот же файл, что служба: рядом с ним лежит второе имя bin/sb, и Host ставит эту папку в PATH сессий.
// Кто пришёл, говорит не команда. Сессию называет её секрет у двери посредника (SB_DOOR): дверь ставит позывной и пропуск машины сама. Вне сессии —
// скрипт по расписанию, человек в терминале — работает только run под пропуском машины: служба отдаёт секреты проектов, чьи сессии на ней стоят.
// Значение живёт в памяти этого процесса и в окружении запущенной команды; в её выводе на месте значения стоят точки. Это защита от случайного:
// команда, которая сама переиначит значение, покажет его.
import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"net/url"
	"os"
	"os/exec"
	"os/signal"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"syscall"
	"time"
)

const (
	secretWait = 30 * time.Second
	sealed     = "•••" // та же отметка, что в записи разговора
	maskMin    = 6     // короче — не прячем: точки встали бы на каждом слоге вывода
)

const secretUsage = `sb secret list — что лежит в сейфе проекта и чего просят; ниже — что лежит у других и к чему можно попросить доступ
sb secret run <имя>[,<имя>] [--file <ПЕРЕМЕННАЯ>] -- <команда> — команда с секретом в переменной, с --file — в файле, а в переменной путь; одна строка в кавычках идёт через оболочку: -- 'curl -H "Authorization: Bearer $HCLOUD_TOKEN" …'
sb secret put <имя> --about "что это" --var ПЕРЕМЕННАЯ[=слово] [--where https://…] [--until 2027-03-12] < значение — положить; две --var — строки ПЕРЕМЕННАЯ=значение
sb secret edit <имя> --until 2027-03-12 | --about "…" | --where https://… — поправить, значение прежнее; у положенного человеком — только срок
sb secret rm <имя> — убрать своё`

// caller — куда и с чем идёт запрос сейфа.
type caller struct{ base, key string }

func secretCaller(fleet string) (caller, error) {
	if door := os.Getenv("SB_DOOR"); door != "" {
		u, err := url.Parse(door)
		if err != nil || u.User == nil {
			return caller{}, errors.New("SB_DOOR не разобран: перезапусти сессию")
		}
		key := u.User.Username()
		u.User = nil
		return caller{u.String(), key}, nil
	}
	home, err := homeDir(fleet)
	if err != nil {
		return caller{}, err
	}
	return machineCaller(home)
}

// machineCaller — флоту под пропуском машины из её папки.
func machineCaller(home string) (caller, error) {
	c, err := readConf(home)
	if err != nil {
		return caller{}, fmt.Errorf("keeper.json не прочитан: %w", err)
	}
	key, _ := machineKey(home)
	if key == "" {
		return caller{}, fmt.Errorf("в папке %s нет пропуска машины", home)
	}
	return caller{c.Base, key}, nil
}

// ask — запрос службе; отказ — её слово и причина.
func (c caller) ask(f map[string]any, out any) error {
	ctx, cancel := context.WithTimeout(context.Background(), secretWait)
	defer cancel()
	var r reply
	if err := postCall(ctx, c.base, c.key, f, &r); err != nil {
		return fmt.Errorf("флот не ответил: %w", err)
	}
	if !r.OK {
		return fmt.Errorf("%s: %s", r.Error, r.Why)
	}
	return json.Unmarshal(r.Result, out)
}

func secretCommand(fleet string, args []string, in io.Reader, out, errOut io.Writer) (int, error) {
	if len(args) == 0 {
		return 2, errors.New(secretUsage)
	}
	if args[0] != "run" && os.Getenv("SB_DOOR") == "" {
		return 1, errors.New("вне сессии флота работает только sb secret run <проект>/<имя> -- <команда>; сессия без SB_DOOR запущена прежней сборкой — перезапусти её")
	}
	c, err := secretCaller(fleet)
	if err != nil {
		return 1, err
	}
	switch args[0] {
	case "list":
		return 0, c.list(out)
	case "put", "edit":
		return 0, c.put(args[0] == "edit", args[1:], in, out)
	case "rm":
		if len(args) != 2 {
			return 2, errors.New("sb secret rm <имя>")
		}
		var none struct{}
		if err := c.ask(map[string]any{"type": "secret.remove", "name": args[1]}, &none); err != nil {
			return 1, err
		}
		fmt.Fprintf(out, "убран: %s\n", args[1])
		return 0, nil
	case "run":
		names, files, argv := []string{}, []string{}, []string(nil)
		for i := 1; i < len(args) && argv == nil; i++ {
			switch {
			case args[i] == "--":
				argv = args[i+1:]
			case args[i] == "--file" && i+1 < len(args):
				i++
				files = append(files, args[i])
			default:
				names = append(names, strings.Split(args[i], ",")...)
			}
		}
		if len(names) == 0 || len(argv) == 0 {
			return 2, errors.New("sb secret run <имя>[,<имя>] [--file <ПЕРЕМЕННАЯ>] -- <команда>")
		}
		return c.run(names, files, argv, in, out, errOut)
	}
	return 2, errors.New(secretUsage)
}

type secretRow struct {
	Name  string            `json:"name"`
	About string            `json:"about"`
	Vars  map[string]string `json:"vars"`
	Put   *struct{}         `json:"put"`
	Ask   *struct {
		By string `json:"by"`
	} `json:"ask"`
	No    *struct{} `json:"no"`
	Until int64     `json:"until"`
}

func (c caller) list(out io.Writer) error {
	var got struct {
		Secrets []secretRow `json:"secrets"`
		Others  []struct{ Project, Name, About string }
	}
	if err := c.ask(map[string]any{"type": "secret.list"}, &got); err != nil {
		return err
	}
	wide := 4
	for _, s := range got.Secrets {
		wide = max(wide, len(s.Name))
	}
	for _, s := range got.Secrets {
		state := ""
		switch {
		case s.Ask != nil:
			state = " · просит " + s.Ask.By
		case s.No != nil && s.Put == nil: // лежит, а отказали в замене — им работают
			state = " · не дан"
		case s.Until != 0:
			state = " · до " + time.UnixMilli(s.Until).Format("02.01.2006")
		}
		fmt.Fprintf(out, "%-*s  %s [%s]%s\n", wide, s.Name, s.About, strings.Join(slices.Sorted(maps.Keys(s.Vars)), " "), state)
	}
	if len(got.Others) > 0 {
		fmt.Fprintln(out, "\nу других проектов — доступ просит secret_ask с same:")
	}
	for _, s := range got.Others {
		fmt.Fprintf(out, "%s/%s  %s\n", s.Project, s.Name, s.About)
	}
	return nil
}

// put — положить значение из ввода; edit — поправить описание. Различает их слово, а не пустой ввод: у команд Antigravity на вводе открытая труба
// без конца, и чтение её не кончилось бы.
func (c caller) put(edit bool, args []string, in io.Reader, out io.Writer) error {
	words := map[string]string{}
	f, vars := map[string]any{"type": "secret.put", "vars": words}, []string{}
	for i := 0; i < len(args); i++ {
		next := func() string { i++; return args[min(i, len(args)-1)] }
		switch a := args[i]; a {
		case "--about", "--where":
			f[a[2:]] = next()
		case "--until":
			day, err := time.Parse(time.DateOnly, next())
			if err != nil {
				return errors.New("--until — день вида 2027-03-12")
			}
			f["until"] = day.UnixMilli()
		case "--var":
			v, word, ok := strings.Cut(next(), "=")
			if !ok {
				word = v
			}
			vars, words[v] = append(vars, v), word
		default:
			if strings.HasPrefix(a, "-") || f["name"] != nil {
				// лишнее слово могло быть самим значением: в ответе его нет
				return errors.New("лишнее слово: значение идёт вводом, а не в строке команды — её видит весь компьютер и пишет история")
			}
			f["name"] = a
		}
	}
	if f["name"] == nil {
		return errors.New(secretUsage)
	}
	said := "в сейфе"
	switch {
	case edit && (len(vars) > 0 || len(f) == 3): // type, vars и name есть всегда
		return errors.New("что править: --until, --about или --where")
	case edit:
		said = "поправлено"
		delete(f, "vars")
	case len(vars) == 0:
		return errors.New("ключ не сохранён: назови --var ПЕРЕМЕННАЯ. Срок, описание и адрес правит sb secret edit")
	default:
		b, err := io.ReadAll(io.LimitReader(in, 64_000*int64(len(vars))+1))
		if err != nil {
			return err
		}
		read, values := map[string]string{}, map[string]string{}
		if len(vars) == 1 {
			read[vars[0]] = strings.TrimRight(string(b), "\r\n")
		} else {
			for line := range strings.Lines(string(b)) {
				k, v, ok := strings.Cut(strings.TrimRight(line, "\r\n"), "=")
				if !ok && k != "" && k[0] != '#' {
					return errors.New("ключ не сохранён: строка не вида ПЕРЕМЕННАЯ=значение. Значение в несколько строк клади отдельным секретом")
				}
				read[strings.TrimPrefix(k, "export ")] = strings.Trim(v, `"'`)
			}
		}
		for _, v := range vars {
			if values[v] = read[v]; values[v] == "" {
				return fmt.Errorf("во вводе нет значения %s", v)
			}
		}
		f["values"] = values
	}
	var got struct {
		Name string `json:"name"`
	}
	if err := c.ask(f, &got); err != nil {
		return err
	}
	fmt.Fprintf(out, "%s: %s\n", said, got.Name)
	return nil
}

// second — подкоманда или имя скрипта: то, что можно записать в строку «кто, когда, чем». Адреса, ключи и всё длинное в неё не идут.
var second = regexp.MustCompile(`^[A-Za-z][\w.:-]{0,30}$`)

// shellLead — ведущие строки оболочки, которые готовят место для команды: «set -o pipefail; cd app && node deploy.mjs» — это node deploy.mjs.
// Строка в кавычках — одно целое: кусок значения из неё подписью не станет.
var shellLead = regexp.MustCompile(`^\s*(?:(?:set|cd|export)\s(?:[^;&\n"'\\]|\\.|"(?:[^"\\]|\\.)*"|'[^']*')*(?:;|&&|\n)\s*)+`)

func runLabel(argv []string) string {
	for i, a := range argv[:len(argv)-1] { // оболочка с командой строкой: подпись — о самой команде
		if i > 0 && (a == "-c" || a == "-Command") && slices.Contains([]string{"sh", "bash", "zsh", "powershell", "pwsh"}, strings.TrimSuffix(filepath.Base(argv[0]), ".exe")) {
			if words := strings.Fields(shellLead.ReplaceAllString(argv[i+1], "")); len(words) > 0 {
				argv = words
			}
			break
		}
	}
	l := strings.TrimSuffix(filepath.Base(argv[0]), ".exe")
	if !second.MatchString(l) { // «ПЕРЕМЕННАЯ=значение команда»: первое слово строки оболочки бывает и таким
		return "sh"
	}
	if len(argv) > 1 && second.MatchString(argv[1]) {
		l += " " + argv[1]
	}
	return cut(l, 80)
}

func (c caller) run(names, files, argv []string, in io.Reader, out, errOut io.Writer) (int, error) {
	line := "" // одна строка — команда оболочки: переменную в ней раскроет оболочка, а не тот, кто звал sb
	if len(argv) == 1 && strings.ContainsAny(argv[0], " \t\n") {
		line = argv[0]
		argv = []string{"sh", "-c", line}
	}
	var got struct {
		Secrets []struct {
			Name   string            `json:"name"`
			Values map[string]string `json:"values"`
		} `json:"secrets"`
	}
	f := map[string]any{"type": "secret.value", "run": runLabel(argv)}
	for i, n := range names { // вне сессии проект называет имя: arena/cloudflare
		if p, own, ok := strings.Cut(n, "/"); ok {
			f["project"], names[i] = p, own
		}
	}
	f["names"] = names
	if err := c.ask(f, &got); err != nil {
		return 1, err
	}
	// сигнал слушается раньше, чем файл ляжет на диск: ушёл терминал или закрылся вывод (… | head) — команда кончается, а не этот процесс, и файл уходит с ней
	sig := make(chan os.Signal, 4)
	for _, s := range []os.Signal{os.Interrupt, syscall.SIGTERM, syscall.SIGHUP, syscall.SIGPIPE} {
		if !signal.Ignored(s) { // заглушил тот, кто пустил: nohup, фон оболочки
			signal.Notify(sig, s)
		}
	}
	defer signal.Stop(sig)
	env, vars, hide, dir := os.Environ(), []string{}, []string{}, ""
	defer func() {
		if dir != "" {
			os.RemoveAll(dir)
		}
	}()
	for _, s := range got.Secrets {
		for k, v := range s.Values {
			if slices.Contains(vars, k) {
				return 2, fmt.Errorf("переменная %s — у двух секретов сразу: команда увидела бы один; запусти их врозь", k)
			}
			hide = append(hide, v)
			if slices.Contains(files, k) {
				if dir == "" {
					var err error
					if dir, err = os.MkdirTemp(os.Getenv("XDG_RUNTIME_DIR"), "sb-secret-"); err != nil { // папка в памяти, если она есть; права 700 ставит сама система
						return 1, err
					}
				}
				path := filepath.Join(dir, k)
				// значение хранится без последнего перевода строки, а ключ SSH без него не читается
				if err := os.WriteFile(path, []byte(strings.TrimRight(v, "\n")+"\n"), 0o600); err != nil {
					return 1, err
				}
				v = path
			}
			env, vars = append(env, k+"="+v), append(vars, k)
		}
	}
	if line != "" {
		argv = shellLine(line, vars)
	}
	so, se := newMask(out, hide), newMask(errOut, hide)
	cmd := exec.Command(argv[0], argv[1:]...)
	cmd.Env, cmd.Stdin, cmd.Stdout, cmd.Stderr = env, in, so, se
	if onWindows { // сигнала о закрытом выводе здесь нет, а PowerShell отказа записи не замечает: шёл бы до своего конца, и файл с ним
		so.cut = func() { cmd.Process.Kill() }
	}
	if err := cmd.Start(); err != nil {
		return 127, err
	}
	go func() {
		for s := range sig {
			cmd.Process.Signal(s)
		}
	}()
	err := cmd.Wait()
	so.end()
	se.end()
	var exit *exec.ExitError
	if err != nil && !errors.As(err, &exit) {
		return 1, err
	}
	if code := cmd.ProcessState.ExitCode(); code >= 0 {
		return code, nil
	}
	if ws, _ := cmd.ProcessState.Sys().(syscall.WaitStatus); ws.Signal() == syscall.SIGPIPE { // вывод закрыл тот, кто его читал: … | head
		return 141, nil
	}
	return 1, errors.New("команда снята: " + cmd.ProcessState.String())
}

// mask — вывод команды, где на месте значений точки. Значение может прийти двумя кусками: хвост, который ещё может стать им, ждёт следующего куска.
type mask struct {
	to   io.Writer
	hide [256][]string // виды значения по первому байту
	rest []byte
	cut  func() // вывод закрыт
}

func newMask(to io.Writer, values []string) *mask {
	m := &mask{to: to}
	add := func(s string) {
		if len(s) >= maskMin {
			m.hide[s[0]] = append(m.hide[s[0]], s)
		}
	}
	for _, v := range values {
		js, _ := json.Marshal(v)
		add(v)
		add(url.QueryEscape(v))
		add(string(js[1 : len(js)-1]))
		for line := range strings.Lines(v) { // файл печатают построчно
			add(strings.TrimSpace(line))
		}
		// base64 пишет тройками байт, и вид значения зависит от того, сколько их перед ним: само, «имя:значение» в заголовке Basic. Прячутся знаки,
		// которые целиком его; base64 переносит строку на 76-м
		for before := range 3 {
			b := base64.StdEncoding.EncodeToString(append(make([]byte, before), v...))[(before*8+5)/6 : (before+len(v))*8/6]
			add(b)
			add(strings.NewReplacer("+", "-", "/", "_").Replace(b))
			for line := range slices.Chunk([]byte(b), 76) {
				add(string(line))
			}
		}
	}
	return m
}

func (m *mask) Write(p []byte) (int, error) {
	m.rest = append(m.rest, p...)
	err := m.flush(false)
	if err != nil && m.cut != nil {
		m.cut()
	}
	return len(p), err
}

func (m *mask) end() { m.flush(true) }

func (m *mask) flush(all bool) error {
	var out bytes.Buffer
	rest := string(m.rest)
	for rest != "" {
		size, waits := 0, false
		for _, h := range m.hide[rest[0]] { // из видов, что начались здесь, — самый длинный: он мог прийти не весь
			if strings.HasPrefix(rest, h) {
				size = max(size, len(h))
			}
			waits = waits || !all && len(rest) < len(h) && strings.HasPrefix(h, rest)
		}
		if waits {
			break
		}
		if size > 0 {
			out.WriteString(sealed)
		} else {
			size = 1
			out.WriteByte(rest[0])
		}
		rest = rest[size:]
	}
	m.rest = []byte(rest)
	_, err := m.to.Write(out.Bytes())
	return err
}
