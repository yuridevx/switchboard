package main

import (
	"os"
	"path/filepath"
	"strings"

	"switchboard/keeper/hold"
)

// proc — оболочка запуска в своём задании Windows: снятие гасит задание целиком.
type proc struct {
	pid  int
	tree *hold.Tree
	exit func() (int, string)
}

func startProc(argv []string, dir string, env []string, stdin, out *os.File, _ string) (*proc, error) {
	tree, err := hold.NewTree("", "", false)
	if err != nil {
		return nil, err
	}
	pid, exit, err := tree.Start(hold.Program{Argv: argv, Dir: dir, Env: env, Stdin: stdin, Stdout: out, Stderr: out})
	if err != nil {
		tree.End(true)
		return nil, err
	}
	return &proc{pid: pid, tree: tree, exit: exit}, nil
}

// wait — код выхода оболочки.
func (p *proc) wait() int {
	code, _ := p.exit()
	return code
}

// kill — всё задание запуска.
func (p *proc) kill() { p.tree.Kill() }

// end — оболочка вышла: снятое задание дожидается «пусто»; после обычного выхода фоновые дети скрипта живут дальше. Возврат — вывод запуска
// больше никто не держит: задание пусто, а унаследовать его потоки мог только процесс задания — выйти из задания нельзя. Сразу после выхода
// оболочки в задании ещё бывает её conhost: «пусто» ждём не дольше outDrain.
func (p *proc) end(killed bool, _ *os.File) bool {
	if killed {
		return p.tree.End(true) == 0
	}
	return p.tree.Leave(outDrain) == 0
}

// onPath — файл <имя>.exe в папках PATH; нет — пусто.
func onPath(name string) string {
	for _, d := range filepath.SplitList(os.Getenv("PATH")) {
		if d == "" {
			continue
		}
		if f := filepath.Join(d, name+".exe"); exists(f) {
			return f
		}
	}
	return ""
}

func exists(f string) bool { _, err := os.Stat(f); return err == nil }

// gitBash — bash из PATH на Windows бывает входом в WSL: Git Bash ищем как Claude Code — по своей переменной и рядом с git: git.exe лежит
// в <Git>\cmd, <Git>\bin или <Git>\mingw64\bin.
func gitBash() string {
	if f := os.Getenv("CLAUDE_CODE_GIT_BASH_PATH"); f != "" && exists(f) {
		return f
	}
	git := onPath("git")
	if git == "" {
		return ""
	}
	for up := filepath.Dir(git); filepath.Dir(up) != up; up = filepath.Dir(up) {
		if f := filepath.Join(up, "bin", "bash.exe"); exists(f) {
			return f
		}
	}
	return ""
}

// shellPath — где оболочка; нет — пусто.
func shellPath(name string) string {
	switch name {
	case "bash":
		return gitBash()
	case "powershell":
		root := os.Getenv("SystemRoot")
		if root == "" {
			root = `C:\Windows`
		}
		return filepath.Join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
	}
	return onPath(name)
}

// shellLine — строка команды sb: из Git Bash (sh на пути) — для sh, иначе — для PowerShell. Там переменные vars видны и как $X — так их пишут в
// любой оболочке, — а код выхода — самой команды.
func shellLine(line string, vars []string) []string {
	if onPath("sh") != "" {
		return []string{"sh", "-c", line}
	}
	head := strings.TrimPrefix(psUTF8, "\ufeff")
	for _, v := range vars {
		head += "$" + v + " = $env:" + v + "\n"
	}
	return append(append([]string{"powershell"}, psArgs...), "-Command", head+line+"\nif ($?) { exit 0 }\nif ($LASTEXITCODE) { exit $LASTEXITCODE }\nexit 1")
}
