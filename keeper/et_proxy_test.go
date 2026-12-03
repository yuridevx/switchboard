package main

// Эталон «вторая часть — посредник» (поток 7, шаг потока 2 «посредник второй частью»). Часть proxy из plan.parts встаёт в ту же цепочку,
// что Host: своя запись, своё состояние в parts ответа keeper.state. Смена и падение Host не трогают процесс посредника — соединение,
// открытое до смены, живо. Смена посредника: Host остановлен → посредник «готов» на том же порту → Host запущен. Посредник не встал —
// failed с причиной самой части. Порт посреднику даёт стенд текстом роли: Keeper порта не знает.
import (
	"bufio"
	"fmt"
	"net"
	"strings"
	"testing"

	"switchboard/keeper/hold"
	"switchboard/keeper/wire"
)

// proxyPlan — план: Host и посредник частями, у каждой своя сборка; посредник держит этот порт.
func proxyPlan(f *fleet, hostBuild, proxyBuild, port int) map[string]any {
	return f.hostPlan(hostBuild, "ok", nil,
		f.withPart(wire.WireMachinePartHost, hostBuild, "ok"),
		f.withPart(wire.WireMachinePartProxy, proxyBuild, f.proxyRole(port)))
}

// partOf — часть с этим именем в ответе о состоянии; её нет — пустая.
func partOf(k keeperHandle, name string) partView {
	for _, p := range stateOf(k).Parts {
		if p.Name == name {
			return p
		}
	}
	return partView{}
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

func callProxy(t *testing.T, port int) (*proxyCall, int64) {
	t.Helper()
	c, err := net.Dial("tcp", fmt.Sprintf("127.0.0.1:%d", port))
	if err != nil {
		t.Fatalf("посредник на порту %d не принял соединение: %v", port, err)
	}
	t.Cleanup(func() { c.Close() })
	c.SetDeadline(testDeadline(t))
	p := &proxyCall{t: t, c: c, r: bufio.NewReader(c)}
	var pid int64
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
	if pid != proxy.Pid || proxy.Build != 1 || host1.Pid == proxy.Pid {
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
	same("смена Host")
	hold.Kill(int(host2.Pid))
	s.until("Host поднят после падения", func() bool { h := hostPart(k); return h.State == "ready" && h.Pid != 0 && h.Pid != host2.Pid })
	same("падение Host")
}

// Смена посредника: к моменту, когда новый посредник взял порт и ещё не сказал «готов», прежний Host вышел, а новый не запущен; после
// «готов» — Host запущен заново, на том же порту отвечает новый посредник.
func TestProxyChangeStopsHostFirst(t *testing.T) {
	s, k, port := proxyStand(t)
	proxy, host := partOf(k, wire.WireMachinePartProxy), hostPart(k)
	release := s.f.gate("proxy ")
	hosts := s.f.saidN("env")
	s.f.setPlan(proxyPlan(s.f, 1, 2, port))
	s.f.push(map[string]any{"type": "plan.changed"})
	s.until("новый посредник взял порт", func() bool { return s.f.saidN("proxy ") == 2 })
	gone(t, "прежний посредник", proxy.Pid)
	gone(t, "прежний Host — до «готов» нового посредника", host.Pid)
	if n := s.f.saidN("env"); n != hosts {
		t.Fatalf("Host запущен до «готов» нового посредника: запусков %d, было %d", n, hosts)
	}
	release()
	s.until("посредник сборки 2 и Host готовы", func() bool {
		p, h := partOf(k, wire.WireMachinePartProxy), hostPart(k)
		return p.Build == 2 && p.State == "ready" && h.State == "ready" && h.Pid != 0 && h.Pid != host.Pid
	})
	now := partOf(k, wire.WireMachinePartProxy)
	if _, pid := callProxy(t, port); pid != now.Pid || now.Pid == proxy.Pid || s.f.saidN("env") != hosts+1 {
		t.Fatalf("после смены посредника: часть %+v, на порту pid %d, запусков Host %d", now, pid, s.f.saidN("env")-hosts)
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
