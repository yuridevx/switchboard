package main

// ВРЕМЕННЫЙ опыт (до слияния убрать): запуски разом под нагрузкой процессора — воспроизвести пустой вывод на Windows.
import (
	"fmt"
	"os/exec"
	"runtime"
	"testing"
)

func TestShellStressTmp(t *testing.T) {
	s, _ := shellStand(t)
	for range runtime.NumCPU() * 3 {
		c := exec.Command("node", "-e", "for(;;){}")
		if err := c.Start(); err != nil {
			t.Fatal(err)
		}
		t.Cleanup(func() { c.Process.Kill(); c.Wait() })
	}
	const rounds, batch = 40, 16
	bad := 0
	for round := range rounds {
		for i := range batch {
			m := map[string]any{"shell": "node", "wait": 600, "script": fmt.Sprintf("import fs from \"node:fs\";import os from \"node:os\";process.stdout.write(fs.realpathSync.native(os.tmpdir())+%q)", fmt.Sprintf("-%d-%d", round, i))}
			m["type"], m["id"], m["from"], m["to"] = "shell.run", "q"+newID(), person, "@win"
			s.f.push(m)
		}
		for range batch {
			res := ran(t, <-s.f.replies)
			if out := fmt.Sprint(res["out"]); out == "" {
				bad++
				again := ran(t, s.shellAsk("shell.wait", person, map[string]any{"run": res["run"]}))
				t.Errorf("круг %d: запуск %v: %v код %v за %v мс — вывод пуст; повторный shell.wait: out %q stderr %q", round, res["run"], res["state"], res["code"], res["ms"], again["out"], again["stderr"])
			}
		}
	}
	t.Logf("запусков %d, пустых %d", rounds*batch, bad)
}
