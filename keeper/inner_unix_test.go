//go:build !windows

package main

import (
	"os"
	"testing"

	"golang.org/x/sys/unix"
)

// Вопрос системе о трубе прерван сигналом — hungUp спрашивает снова: труба без пишущих концов названа такой, с пишущим концом — нет.
func TestHungUpAsksAgainAfterInterrupt(t *testing.T) {
	real := poll
	t.Cleanup(func() { poll = real })
	interrupted := false
	poll = func(fds []unix.PollFd, timeout int) (int, error) {
		if !interrupted {
			interrupted = true
			return -1, unix.EINTR
		}
		return real(fds, timeout)
	}
	r, w, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	defer r.Close()
	if hungUp(r) {
		t.Fatal("труба с пишущим концом названа брошенной")
	}
	w.Close()
	interrupted = false
	if !hungUp(r) {
		t.Fatal("прерванный вопрос о трубе без пишущих концов дал «её держат»")
	}
}
