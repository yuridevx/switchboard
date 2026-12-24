// keeper — служба ОС машины: держит Host названной сборки через держателя и подменяет себя. Сам ничего не решает: что ставить, говорит
// план флота. Тот же файл в режиме hold — держатель одного процесса: им пользуются Keeper для Host и Host для сессий.
package main

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"os/signal"
	"path/filepath"
	"runtime"
	"strconv"
	"strings"
	"syscall"

	"switchboard/keeper/files"
)

const usage = "keeper: run | install --base <https://адрес флота> [--bare — без службы ОС: keeper run запускаешь сам, вышел с кодом 3 — снова] | uninstall | check | git | version; у run, check, git и uninstall — --name <флот>; uninstall снимает машину целиком: служба, процессы флота, запись в списке флота и папка флота с данными Host; машину, поставленную с --bare, снимает тот, кто ставил: останавливает её процессы, отзывает пропуск и убирает папку или контейнер"

// build — номер сборки: его ставит сборка (-ldflags "-X main.build=412"); у файла, собранного руками, — 0.
var build = "0"

func buildNumber() int { n, _ := strconv.Atoi(build); return n }

func osName() string { return runtime.GOOS + " " + runtime.GOARCH }

// takeName — снять --name <флот> с аргументов: флот этой команды и остальные аргументы; без --name флот пуст.
func takeName(args []string) (fleet string, rest []string, err error) {
	for i := 0; i < len(args); i++ {
		if args[i] == "--" { // дальше — чужая команда: её --name не наш
			return fleet, append(rest, args[i:]...), nil
		}
		if args[i] != "--name" {
			rest = append(rest, args[i])
			continue
		}
		if i+1 >= len(args) || !files.Name(args[i+1]) {
			return "", nil, errors.New("--name <флот> — без путей")
		}
		fleet = args[i+1]
		i++
	}
	return fleet, rest, nil
}

func serviceName(fleet string) string { return "switchboard2-keeper-" + fleet }

// runArgs — команда, которой ОС поднимает keeper этого флота.
func runArgs(fleet string) []string { return []string{"run", "--name", fleet} }

// homeDir — папка флота на машине: SB_HOME или ~/.switchboard2/<флот>.
func homeDir(fleet string) (string, error) {
	if h := os.Getenv("SB_HOME"); h != "" {
		return h, nil
	}
	if fleet == "" {
		return "", errors.New("какой флот: --name <флот>")
	}
	u, err := os.UserHomeDir()
	if err != nil {
		return "", err
	}
	return filepath.Join(u, ".switchboard2", fleet), nil
}

func main() {
	if len(os.Args) < 2 {
		fail(2, usage)
	}
	cmd, args := os.Args[1], os.Args[2:]
	// второе имя файла — команда сейфа и только она: служба машины зовётся своим именем
	if strings.TrimSuffix(filepath.Base(os.Args[0]), ".exe") == "sb" && cmd != "secret" {
		fail(2, secretUsage)
	}
	var err error
	var fleet string
	if cmd != "version" {
		if fleet, args, err = takeName(args); err != nil {
			fail(1, cmd+": "+err.Error())
		}
	}
	switch cmd {
	case "version":
		fmt.Println(build)
	case "run":
		os.Exit(runFleet(fleet, args))
	case "check":
		// проверка файла перед подменой: папка флота читается этой сборкой; одна строка JSON, код 0 или 1
		var home string
		if home, err = homeDir(fleet); err == nil {
			r := checkHome(home)
			b, _ := json.Marshal(r)
			fmt.Println(string(b))
			if !r.Ok {
				os.Exit(1)
			}
		}
	case "install":
		err = install(args, fleet, bufio.NewReader(os.Stdin), osService)
	case "uninstall":
		if len(args) > 0 {
			err = fmt.Errorf("незнакомый аргумент %q", args[0])
		} else if fleet == "" {
			err = errors.New("какой флот: --name <флот>")
		} else {
			err = uninstall(fleet, osService(fleet), os.Stdout)
		}
	case "secret":
		var code int
		if code, err = secretCommand(fleet, args, os.Stdin, os.Stdout, os.Stderr); err == nil || code > 1 {
			if err != nil {
				fail(code, err.Error())
			}
			os.Exit(code)
		}
	case "git":
		var home string
		if len(args) != 1 {
			err = errors.New("помощник учётных данных git: keeper git --name <флот> get")
		} else if home, err = homeDir(fleet); err == nil {
			err = gitCredential(home, args[0], os.Stdin, os.Stdout)
		}
	default:
		fail(2, usage)
	}
	if err != nil {
		fail(1, cmd+": "+err.Error())
	}
}

func fail(code int, text string) {
	fmt.Fprintln(os.Stderr, text)
	os.Exit(code)
}

// runFleet — keeper этого флота до сигнала ОС или до подмены себя; служба Windows идёт через свой обработчик.
func runFleet(fleet string, args []string) int {
	if len(args) > 0 {
		fmt.Fprintln(os.Stderr, "keeper: run: незнакомый аргумент "+strconv.Quote(args[0]))
		return 2
	}
	if asService() {
		return runService(fleet)
	}
	k, err := startKeeper(fleet, Options{})
	if err != nil {
		fmt.Fprintln(os.Stderr, "keeper: "+err.Error())
		return 1
	}
	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGTERM, os.Interrupt)
	select {
	case <-sig:
		k.Stop()
		return 0
	case <-k.Done():
		return exitUpdated
	}
}

// exitUpdated — код выхода после подмены себя: не ноль, чтобы ОС подняла новый файл.
const exitUpdated = 3

// startKeeper — keeper на папке этого флота.
func startKeeper(fleet string, o Options) (*Keeper, error) {
	home, err := homeDir(fleet)
	if err != nil {
		return nil, err
	}
	k, err := newKeeper(home, o)
	if err != nil {
		return nil, err
	}
	k.Run()
	return k, nil
}
