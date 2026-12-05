package main

// Эталон «вторая часть — посредник» (поток 7, шаг потока 2 «посредник второй частью»; эталон перехода потока 7). Часть proxy из plan.parts
// встаёт в ту же цепочку, что Host: своя запись, своё состояние в parts ответа keeper.state. Смена и падение Host не трогают процесс
// посредника — соединение, открытое до смены, живо. Смена посредника не трогает Host: зависимостей и порядка между частями Keeper не
// ведёт. Посредник не встал — failed с причиной самой части. Порт посреднику даёт стенд текстом роли: Keeper порта не знает.
import (
	"bufio"
	"fmt"
	"net"
	"slices"
	"strings"
	"testing"

	"switchboard/keeper/hold"
	"switchboard/keeper/wire"
)

// proxyPlan — план: Host и посредник частями, у каждой своя сборка; посредник держит этот порт.
func proxyPlan(f *fleet, hostBuild, proxyBuild, port int) map[string]any {
	return f.withPart(f.hostPlan(hostBuild, "ok", nil), wire.WireMachinePartProxy, proxyBuild, f.proxyRole(port))
}

// saidN — сколько слов процессов с этим началом слышал стенд.
func (f *fleet) saidN(prefix string) int {
	f.mu.Lock()
	defer f.mu.Unlock()
	n := 0
	for _, w := range f.said {
		if strings.HasPrefix(w, prefix) {
			n++
		}
	}
	return n
}

// freePort — свободный порт машины.
func freePort(t *testing.T) (net.Listener, int) {
	t.Helper()
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { ln.Close() })
	return ln, ln.Addr().(*net.TCPAddr).Port
}

// proxyCall — открытый вызов посредника: соединение и номер процесса, который на него ответил.
type proxyCall struct {
	t *testing.T
	c net.Conn
	r *bufio.Reader
}

func callProxy(t *testing.T, port int) (*proxyCall, int) {
	t.Helper()
	c, err := net.Dial("tcp", fmt.Sprintf("127.0.0.1:%d", port))
	if err != nil {
		t.Fatalf("посредник на порту %d не принял соединение: %v", port, err)
	}
	t.Cleanup(func() { c.Close() })
	c.SetDeadline(testDeadline(t))
	p := &proxyCall{t: t, c: c, r: bufio.NewReader(c)}
	var pid int
	l, _ := p.r.ReadString('\n')
	if n, _ := fmt.Sscanf(l, "proxy %d\n", &pid); n != 1 {
		t.Fatalf("ответ посредника на соединение: %q", l)
	}
	return p, pid
}

// alive — соединение живо: посредник отвечает на его строку.
func (p *proxyCall) alive() bool {
	fmt.Fprintln(p.c, "вызов")
	l, _ := p.r.ReadString('\n')
	return l == "echo вызов\n"
}

// proxyStand — Keeper исполнил план с Host и посредником сборок 1: обе части готовы. Возврат — порт посредника.
func proxyStand(t *testing.T) (*stand, keeperHandle, int) {
	t.Helper()
	ln, port := freePort(t)
	ln.Close()
	s := newStand(t)
	s.f.setPlan(proxyPlan(s.f, 1, 1, port))
	k := s.start()
	s.until("Host сборки 1 готов", partIs(k, "ready"))
	s.planned() // барьер: план флота исполнен
	if partOf(k, wire.WireMachinePartProxy).Name == "" {
		t.Fatalf("в состоянии Keeper нет части proxy, названной планом: %s", k.StateJSON())
	}
	s.until("посредник готов", func() bool { return partOf(k, wire.WireMachinePartProxy).State == "ready" })
	return s, k, port
}

// Смена Host по плану и падение Host: процесс посредника тот же, порт тот же, соединение, открытое до смены, живо.
func TestHostChangeAndFallLeaveProxyAlone(t *testing.T) {
	s, k, port := proxyStand(t)
	proxy, host1 := partOf(k, wire.WireMachinePartProxy), hostPart(k)
	call, pid := callProxy(t, port)
	if int64(pid) != proxy.Pid || proxy.Build != 1 || host1.Pid == proxy.Pid {
		t.Fatalf("посредник в состоянии Keeper: %+v, а на порту отвечает pid %d", proxy, pid)
	}
	same := func(when string) {
		t.Helper()
		if now := partOf(k, wire.WireMachinePartProxy); now.Pid != proxy.Pid || now.State != "ready" || !alive(proxy.Pid) || s.f.saidN("proxy ") != 1 {
			t.Fatalf("%s: посредник тронут — был pid %d, стал %+v, запусков %d", when, proxy.Pid, now, s.f.saidN("proxy "))
		}
		if !call.alive() {
			t.Fatalf("%s: соединение с посредником, открытое до неё, оборвано", when)
		}
	}
	s.f.setPlan(proxyPlan(s.f, 2, 1, port))
	s.f.push(map[string]any{"type": "plan.changed"})
	s.until("Host сборки 2 готов", func() bool { h := hostPart(k); return h.Build == 2 && h.State == "ready" })
	host2 := hostPart(k)
	if host2.Pid == host1.Pid {
		t.Fatalf("Host сборки 2 — прежний процесс: %+v", host2)
	}
	s.planned() // барьер: план со сменой Host исполнен целиком
	same("смена Host")
	hold.Kill(int(host2.Pid))
	s.until("Host поднят после падения", func() bool { h := hostPart(k); return h.State == "ready" && h.Pid != 0 && h.Pid != host2.Pid })
	same("падение Host")
}

// Смена посредника не трогает Host. Чьё: тикет pmx6r0757-228, п. 4 («смена одной части не трогает процесс другой», ведущая потока 2
// code-host-build) и слово потока 4 (code-host-secret, 4 дек.: «смена посредника Host не трогает, зависимостей между частями и порядка
// нет, pid Host тот же»; порт двери постоянный, оборванный канал Host открывает заново). К моменту, когда новый посредник взял порт и ещё
// не сказал «готов»: прежний посредник вышел, соединение, открытое к нему, закрыто, часть proxy — новый процесс в состоянии «запущена»;
// Host — тот же процесс, готов. После «готов»: посредник сборки 2 готов на том же порту, Host — тот же процесс, запусков Host не прибавилось.
func TestProxyChangeLeavesHostAlone(t *testing.T) {
	s, k, port := proxyStand(t)
	proxy, host := partOf(k, wire.WireMachinePartProxy), hostPart(k)
	call, _ := callProxy(t, port)
	release := s.f.gate("proxy ")
	hosts := s.f.saidN("env")
	s.f.setPlan(proxyPlan(s.f, 1, 2, port))
	s.f.push(map[string]any{"type": "plan.changed"})
	s.until("новый посредник взял порт и ещё не «готов»: часть proxy — новый процесс в состоянии «запущена»", func() bool {
		now := partOf(k, wire.WireMachinePartProxy)
		return s.f.saidN("proxy ") == 2 && now.Pid != 0 && now.Pid != proxy.Pid && now.State == "started"
	})
	gone(t, "прежний посредник", proxy.Pid)
	if call.alive() {
		t.Fatal("соединение, открытое к прежнему посреднику, живо после его выхода")
	}
	same := func(when string) {
		t.Helper()
		if h := hostPart(k); h.Pid != host.Pid || h.State != "ready" || !alive(host.Pid) || s.f.saidN("env") != hosts {
			t.Fatalf("%s: Host тронут — был pid %d, стал %+v, запусков прибавилось %d", when, host.Pid, h, s.f.saidN("env")-hosts)
		}
	}
	same("новый посредник ещё не «готов»")
	release()
	s.until("посредник сборки 2 готов", func() bool {
		p := partOf(k, wire.WireMachinePartProxy)
		return p.Build == 2 && p.State == "ready"
	})
	s.planned() // барьер: план со сменой посредника исполнен целиком
	same("смена посредника")
	now := partOf(k, wire.WireMachinePartProxy)
	if _, pid := callProxy(t, port); int64(pid) != now.Pid || now.Pid == proxy.Pid {
		t.Fatalf("после смены посредника: часть %+v, на порту pid %d", now, pid)
	}
}

// Порт посредника занят чужим процессом: посредник «готов» не говорит и выходит — часть proxy в состоянии failed, причина — слова самой
// части; чужой слушатель цел.
func TestProxyThatCannotStartIsFailedWithItsOwnWords(t *testing.T) {
	alien, port := freePort(t)
	s := newStand(t)
	s.f.setPlan(proxyPlan(s.f, 1, 1, port))
	k := s.start()
	s.until("план флота взят", func() bool { return s.n("plan") > 0 })
	s.planned() // барьер: взятый до этого вопроса план исполнен
	if partOf(k, wire.WireMachinePartProxy).Name == "" {
		t.Fatalf("в состоянии Keeper нет части proxy, названной планом: %s", k.StateJSON())
	}
	s.until("посредник не встал", func() bool { return partOf(k, wire.WireMachinePartProxy).State == "failed" })
	if p := partOf(k, wire.WireMachinePartProxy); !strings.Contains(p.Why, fmt.Sprintf("порт %d занят", port)) || p.Pid != 0 {
		t.Fatalf("причина сбоя посредника — не слова самой части: %+v", p)
	}
	if s.f.saidN("proxy ") != 0 {
		t.Fatal("посредник взял занятый порт")
	}
	c, err := net.Dial("tcp", alien.Addr().String())
	if err != nil {
		t.Fatalf("чужой слушатель на порту посредника тронут: %v", err)
	}
	c.Close()
}

// План меняет и посредника, и Host: посредник подменяется первым и говорит «готов» раньше, чем Keeper останавливает прежний Host. Чьё:
// тикет pmx6r0757-471, слово ведущей потока 4 (code-host-secret, 5 дек.: «посредник готов → Host запущен»; на проде новый Host поднял
// сессии со старым посредником, Keeper остановил посредника посреди перезапуска сессии — секрет сессии: no_proxy). Порядок частей — порядок
// плана: его задаёт сборка, Keeper ведёт части по одной. Пока новый посредник не сказал «готов»: Host — прежний процесс, готов, запусков
// Host не прибавилось. После «готов»: Host — новый процесс сборки 2, посредник — тот же процесс, что сказал «готов», запущен один раз.
func TestProxyReadyBeforeHostChange(t *testing.T) {
	s, k, port := proxyStand(t)
	proxy, host := partOf(k, wire.WireMachinePartProxy), hostPart(k)
	release := s.f.gate("proxy ")
	hosts := s.f.saidN("env")
	// план сборки: посредник раньше Host
	p := proxyPlan(s.f, 2, 2, port)
	parts := p["parts"].([]any)
	at := slices.IndexFunc(parts, func(x any) bool { return x.(map[string]any)["name"] == "host" })
	p["parts"] = append(slices.Delete(slices.Clone(parts), at, at+1), parts[at])
	s.f.setPlan(p)
	s.f.push(map[string]any{"type": "plan.changed"})
	s.until("новый посредник запущен и ещё не «готов»", func() bool {
		now := partOf(k, wire.WireMachinePartProxy)
		return s.f.saidN("proxy ") == 2 && now.Pid != 0 && now.Pid != proxy.Pid && now.State == "started"
	})
	if h := hostPart(k); h.Pid != host.Pid || h.State != "ready" || h.Build != 1 || !alive(host.Pid) || s.f.saidN("env") != hosts || s.n("host_stop") != 0 {
		t.Fatalf("посредник ещё не «готов», а Host уже тронут: был pid %d, стал %+v, запусков прибавилось %d, остановок %d", host.Pid, h, s.f.saidN("env")-hosts, s.n("host_stop"))
	}
	started := partOf(k, wire.WireMachinePartProxy)
	release()
	s.until("Host сборки 2 готов", func() bool {
		h := hostPart(k)
		return h.Build == 2 && h.State == "ready" && h.Pid != host.Pid
	})
	if now := partOf(k, wire.WireMachinePartProxy); now.Pid != started.Pid || now.Build != 2 || now.State != "ready" || s.f.saidN("proxy ") != 2 {
		t.Fatalf("после смены обеих частей посредник: %+v, ждали готовый процесс %d сборки 2; запусков посредника %d", now, started.Pid, s.f.saidN("proxy "))
	}
}
