package main

// Стенд по договору: что стенд отдаёт Keeper и чем притворяется, сверено с формами договора (пакет wire).
import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"testing"

	"switchboard/keeper/wire"
)

// strictPlan — план разобран структурой договора строго: поле, которого в договоре нет, — ошибка.
func strictPlan(b []byte) (wire.WirePlan, error) {
	var p wire.WirePlan
	d := json.NewDecoder(bytes.NewReader(b))
	d.DisallowUnknownFields()
	return p, d.Decode(&p)
}

// План стенда — план договора: разбирается структурой договора строго и без потерь; ревизия названа; части и программы — как названы
// (части keeper и host у плана стенда есть всегда), их файлы лежат у флота под названным sha256. Поле мимо договора строгий разбор не пропускает.
func TestStandPlanIsContractPlan(t *testing.T) {
	f := newFleet(t)
	node := wire.WirePlanPartNeedsItem{Name: wire.WireProgramNameNode, Version: "24.23.0"}
	plans := map[string]map[string]any{
		"прежние поля и rev": f.hostPlan(3, "ok", nil),
		"части и программы": f.hostPlan(4, "ok", nil, f.withPart(wire.WireMachinePartHost, 4, "ok", node), f.withPart(wire.WireMachinePartProxy, 2, "proxy 1"),
			f.withProgram(wire.WireProgramNameNode, "24.23.0", "node")),
	}
	for name, m := range plans {
		b, _ := json.Marshal(m)
		p, err := strictPlan(b)
		if err != nil {
			t.Fatalf("%s: план стенда не разобран структурой договора: %v", name, err)
		}
		back, _ := json.Marshal(p)
		// сравнение — разобранным JSON: план без with стенд отдаёт своими числами Go
		var want, got map[string]any
		json.Unmarshal(b, &want)
		json.Unmarshal(back, &got)
		if !reflect.DeepEqual(want, got) {
			t.Fatalf("%s: план стенда %s, структурой договора — %s", name, b, back)
		}
		if p.Rev == 0 || p.Host.Sha256 == "" || p.Keeper.Sha256 == "" {
			t.Fatalf("%s: rev %d при сборке %d, файлы %+v %+v", name, p.Rev, p.Build, p.Host, p.Keeper)
		}
	}
	b, _ := json.Marshal(plans["части и программы"])
	p, _ := strictPlan(b)
	// части keeper и host у плана стенда свои; названная часть host встала на место своей, proxy — добавлена
	if len(p.Parts) != 3 || p.Parts[0].Name != "keeper" || p.Parts[1].Name != "host" || len(p.Parts[1].Needs) != 1 || p.Parts[1].Needs[0] != node || p.Parts[2].Name != "proxy" || p.Parts[2].Needs == nil {
		t.Fatalf("части плана: %+v", p.Parts)
	}
	named := false
	for _, g := range p.Programs {
		named = named || (g.Name == wire.WireProgramNameNode && g.Version == "24.23.0")
	}
	if !named {
		t.Fatalf("названной программы нет в плане: %+v", p.Programs)
	}
	files := []struct{ name, sha string }{}
	for _, part := range p.Parts {
		files = append(files, struct{ name, sha string }{part.File, part.Sha256})
	}
	for _, g := range p.Programs {
		files = append(files, struct{ name, sha string }{g.File, g.Sha256})
	}
	for _, file := range files {
		if sha(f.files[file.name]) != file.sha {
			t.Fatalf("файл %s у флота не тот, что назван в плане", file.name)
		}
	}
	plans["прежние поля и rev"]["tag"] = "7"
	b, _ = json.Marshal(plans["прежние поля и rev"])
	if _, err := strictPlan(b); err == nil {
		t.Fatal("план с полем мимо договора разобран строго без ошибки")
	}
}

// proxyRun — поддельный посредник отдельным процессом: сборка с этой ролью запущена, как запускается часть машины.
func proxyRun(t *testing.T, role string) (cmd *exec.Cmd, closeInput func(), out *bufio.Reader, stderr *bytes.Buffer) {
	t.Helper()
	dir := filepath.Join(t.TempDir(), "src")
	os.MkdirAll(dir, 0o700)
	main := filepath.Join(dir, "main.ts")
	os.WriteFile(main, []byte(role+"\n"), 0o600)
	cmd = exec.Command(self(), main)
	cmd.Env = append(os.Environ(), "SB_BUILD=5")
	stderr = &bytes.Buffer{}
	cmd.Stderr = stderr
	in, _ := cmd.StdinPipe()
	o, _ := cmd.StdoutPipe()
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { in.Close(); cmd.Process.Kill(); cmd.Wait() })
	return cmd, func() { in.Close() }, bufio.NewReader(o), stderr
}

// Роль proxy поддельной части: «готов» договора с частью proxy; соединению — строка о себе и эхо, пока оно открыто; второй на том же
// порту «готов» не говорит и выходит с причиной в stderr; ввод закрыт — выход 0.
func TestStandProxyRole(t *testing.T) {
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	port := ln.Addr().(*net.TCPAddr).Port
	ln.Close()
	f := newFleet(t)
	cmd, closeInput, out, _ := proxyRun(t, f.proxyRole(port))
	line, _ := out.ReadString('\n')
	var ready wire.WireReady
	if json.Unmarshal([]byte(line), &ready) != nil || ready != (wire.WireReady{Type: wire.WireReadyType, Part: wire.WireMachinePartProxy, Build: 5, Pid: int64(cmd.Process.Pid)}) {
		t.Fatalf("строка «готов» посредника: %q", line)
	}
	c, err := net.Dial("tcp", fmt.Sprintf("127.0.0.1:%d", port))
	if err != nil {
		t.Fatal(err)
	}
	defer c.Close()
	c.SetDeadline(testDeadline(t))
	r := bufio.NewReader(c)
	if l, _ := r.ReadString('\n'); l != fmt.Sprintf("proxy %d\n", cmd.Process.Pid) {
		t.Fatalf("ответ посредника на соединение: %q", l)
	}
	if !f.saidHas(fmt.Sprintf("proxy %d", cmd.Process.Pid)) {
		t.Fatal("посредник сказал «готов» раньше своего слова стенду")
	}
	second, _, secondOut, secondErr := proxyRun(t, fmt.Sprintf("proxy %d", port))
	if l, _ := secondOut.ReadString('\n'); l != "" {
		t.Fatalf("второй посредник на занятом порту сказал: %q", l)
	}
	if err := second.Wait(); err == nil || !strings.Contains(secondErr.String(), "занят") {
		t.Fatalf("второй посредник на занятом порту: выход %v, stderr %q", err, secondErr.String())
	}
	fmt.Fprintln(c, "вызов")
	if l, _ := r.ReadString('\n'); l != "echo вызов\n" {
		t.Fatalf("открытое соединение после отказа второму: %q", l)
	}
	closeInput()
	if err := cmd.Wait(); err != nil {
		t.Fatalf("посредник после закрытия ввода: %v", err)
	}
}
