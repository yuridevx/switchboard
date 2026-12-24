package hold

import (
	"slices"
	"strings"
	"testing"
)

// чьё: факт — дев-флот 22 дек. 2026: переменные машины у команд сессии вели пробу в живую папку; дизайн «Сейф секретов»: адрес двери — сессии.
func TestSessionGetsOnlyItsDoor(t *testing.T) {
	t.Setenv("SB_HOME", "/флот")
	t.Setenv("SB_DOOR_KEY", "чужое")
	t.Setenv("SB_DOOR", "http://s-1.sig@127.0.0.1:1")
	got := slices.DeleteFunc((&holder{spec: spec{owner: "host"}}).env(), func(kv string) bool { return !strings.HasPrefix(kv, "SB_") })
	if !slices.Equal(got, []string{"SB_DOOR=http://s-1.sig@127.0.0.1:1"}) {
		t.Fatalf("окружение сессии: %v", got)
	}
}
