package main

// Файл Keeper отдельным процессом: команды, коды выхода и слова — то, что видят человек, служба ОС и прежний Keeper перед подменой.
import (
	"bytes"
	"encoding/json"
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"runtime"
	"strings"
	"testing"
)

// keeperCommand — команда файла Keeper и её исход: код выхода, stdout, stderr.
func keeperCommand(t *testing.T, env []string, args ...string) (int, string, string) {
	t.Helper()
	cmd := exec.Command(self(), args...)
	cmd.Env = append(append(os.Environ(), "KEEPER_TEST_REAL=1"), env...)
	var out, errs bytes.Buffer
	cmd.Stdout, cmd.Stderr = &out, &errs
	err := cmd.Run()
	var exit *exec.ExitError
	if err != nil && !errors.As(err, &exit) {
		t.Fatal(err)
	}
	return cmd.ProcessState.ExitCode(), out.String(), errs.String()
}

// Команда check: им прежний Keeper проверяет новый файл — строка JSON с номером сборки, код 0; файл папки флота не читается — ok false с его
// именем, код 1. Папку называет SB_HOME, без неё — --name: ~/.switchboard2/<флот>.
func TestCheckCommandReadsFleetFolder(t *testing.T) {
	s := newStand(t)
	s.f.setPlan(s.f.hostPlan(1, "ok", nil))
	k := s.start()
	s.until("Host сборки 1 готов", partIs(k, "ready"))
	k.Stop()
	type answer struct {
		Ok    bool
		Build *int
		Why   string
	}
	check := func(env []string, args ...string) (int, answer) {
		t.Helper()
		var a answer
		code, out, errs := keeperCommand(t, env, append([]string{"check"}, args...)...)
		if json.Unmarshal([]byte(out), &a) != nil || a.Build == nil || strings.Count(out, "\n") != 1 {
			t.Fatalf("ответ check — не одна строка JSON с номером сборки: %q, stderr %q", out, errs)
		}
		return code, a
	}
	if code, a := check([]string{"SB_HOME=" + s.home}); code != 0 || !a.Ok || *a.Build != 0 {
		t.Fatalf("годная папка флота: код %d, ответ %+v", code, a)
	}
	for name, bad := range map[string]string{"keeper.json": "{", "plan.json": `{"build":"один"}`, "parts.json": `{"host":[1]}`} {
		file := filepath.Join(s.home, name)
		was, _ := os.ReadFile(file)
		os.WriteFile(file, []byte(bad), 0o600)
		if code, a := check([]string{"SB_HOME=" + s.home}); code != 1 || a.Ok || !strings.Contains(a.Why, name) {
			t.Fatalf("негодный %s: код %d, ответ %+v", name, code, a)
		}
		os.WriteFile(file, was, 0o600)
	}
	// папка по имени флота: негодный файл лежит именно в ней
	root := t.TempDir()
	home := filepath.Join(root, ".switchboard2", "work")
	os.MkdirAll(home, 0o700)
	os.WriteFile(filepath.Join(home, "plan.json"), []byte("{"), 0o600)
	user := []string{"SB_HOME=", "HOME=" + root, "USERPROFILE=" + root}
	if code, a := check(user, "--name", "work"); code != 1 || !strings.Contains(a.Why, "plan.json") {
		t.Fatalf("папка флота по имени: код %d, ответ %+v", code, a)
	}
}

// Отказы команд — словом в stderr и кодом: 2 — команда или аргумент не те, 1 — команда не вышла. version называет сборку.
func TestCommandRefusals(t *testing.T) {
	broken := t.TempDir()
	os.WriteFile(filepath.Join(broken, "keeper.json"), []byte("{"), 0o600)
	for _, c := range []struct {
		args, env []string
		code      int
		word      string
	}{
		{[]string{"нет-такой"}, nil, 2, "keeper: run | install"},
		{[]string{"run", "лишнее"}, []string{"SB_HOME=" + broken}, 2, "незнакомый аргумент"},
		{[]string{"run"}, []string{"SB_HOME=" + broken}, 1, "keeper.json не прочитан"},
		{[]string{"run"}, []string{"SB_HOME="}, 1, "--name <флот>"},
		{[]string{"check"}, []string{"SB_HOME="}, 1, "--name <флот>"},
		{[]string{"check", "--name"}, nil, 1, "--name <флот> — без путей"},
		{[]string{"check", "--name", "../x"}, nil, 1, "без путей"},
		{[]string{"check", "--name", `a\b`}, nil, 1, "без путей"},
		{[]string{"check", "--name", ".x"}, nil, 1, "без путей"},
		{[]string{"uninstall"}, nil, 1, "--name <флот>"},
		{[]string{"uninstall", "--name", "work", "лишнее"}, nil, 1, "незнакомый аргумент"},
		{[]string{"install", "--base", "ftp://x"}, nil, 1, "--base https://"},
		{[]string{"install", "--base", "https://x", "лишнее"}, nil, 1, "незнакомый аргумент"},
	} {
		if code, out, errs := keeperCommand(t, c.env, c.args...); code != c.code || !strings.Contains(errs, c.word) || out != "" {
			t.Errorf("%v: код %d, ждали %d; stderr %q, ждали «%s»; stdout %q", c.args, code, c.code, errs, c.word, out)
		}
	}
	if code, out, _ := keeperCommand(t, nil, "version"); code != 0 || out != "0\n" {
		t.Errorf("version: код %d, %q", code, out)
	}
}

// Подмена себя у процесса: файл на диске — из плана, код выхода — 3, а не 0: по нему служба ОС поднимает новый файл.
func TestSelfUpdateExitsForServiceToRaiseNewFile(t *testing.T) {
	s := newStand(t)
	bin := filepath.Join(t.TempDir(), binName("keeper"))
	me, _ := os.ReadFile(self())
	if err := os.WriteFile(bin, me, 0o755); err != nil {
		t.Fatal(err)
	}
	// новый файл отвечает на check «годен, сборка 0»: в Windows — тот же файл с хвостом, у остальных — скрипт
	next := []byte("#!/bin/sh\necho '{\"ok\":true,\"build\":0}'\n")
	if runtime.GOOS == "windows" {
		next = append(me[:len(me):len(me)], 0)
	}
	p := s.f.hostPlan(1, "ok", nil)
	parts := p["parts"].([]any)
	parts[0] = s.f.keeperPart("k-next", 0, next)
	s.f.setPlan(p)
	cmd := exec.Command(bin, "run")
	cmd.Env = append(os.Environ(), "KEEPER_TEST_REAL=1", "KEEPER_TEST_VERSION=0", "SB_HOME="+s.home)
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	exited := make(chan struct{})
	go func() { cmd.Wait(); close(exited) }()
	t.Cleanup(func() { cmd.Process.Kill(); <-exited })
	waitChan(t, "Keeper вышел после подмены", exited)
	if code := cmd.ProcessState.ExitCode(); code != 3 || shaFile(bin) != sha(next) || !s.f.ledgerHas("keeper.updated", "") {
		t.Fatalf("после подмены: код %d, файл из плана %v: %s", code, shaFile(bin) == sha(next), journalText(s.home))
	}
}

// Программа держателя: негодные флаги — код 2, нет папки флота или программы — код 1 и причина; записи о процессе нет. Путь программы в
// --program — всё после второй запятой, запятые в нём бывают.
func TestHolderCommandRefusals(t *testing.T) {
	home := t.TempDir()
	t.Cleanup(func() { killHolders(home) })
	ok := []string{"--id", sessID, "--owner", "host"}
	for _, c := range []struct {
		args []string
		home string
		code int
		word string
	}{
		{[]string{"--owner", "host", "--", self(), "app"}, home, 2, "--id"},
		{[]string{"--id", "../x", "--owner", "host", "--", self(), "app"}, home, 2, "--id"},
		{[]string{"--id", sessID, "--owner", "чужой", "--", self(), "app"}, home, 2, "--owner"},
		{append(ok[:4:4], "--program", "node,24", "--", self(), "app"), home, 2, "--program"},
		{append(ok[:4:4], "--tag", "1", "--", self(), "app"), home, 2, "--id"},
		{ok, home, 2, "команда"},
		{append(ok[:4:4], "--", self(), "app"), "", 1, "SB_HOME"},
		{append(ok[:4:4], "--", filepath.Join(home, "нет-такой")), home, 1, "hold: "},
	} {
		cmd := exec.Command(holderFile(), c.args...)
		cmd.Env = append(os.Environ(), "SB_HOME="+c.home)
		var errs bytes.Buffer
		cmd.Stderr = &errs
		out, _ := cmd.Output()
		if code := cmd.ProcessState.ExitCode(); code != c.code || !strings.Contains(errs.String(), c.word) || len(out) != 0 || len(heldFiles(home)) != 0 {
			t.Errorf("%v: код %d, ждали %d; stderr %q; stdout %q; записей %d", c.args, code, c.code, errs.String(), out, len(heldFiles(home)))
		}
	}
	h, _, errText := holdWith(t, home, append(ok[:4:4], "--program", "node,24.23.0,/opt/a,b/node"))
	if h.Port == 0 {
		t.Fatalf("держатель не запустился: %s", errText())
	}
	if len(h.Programs) != 2 || h.Programs[1].Path != "/opt/a,b/node" || h.Programs[1].Version != "24.23.0" {
		t.Fatalf("программы в записи: %+v", h.Programs)
	}
}
