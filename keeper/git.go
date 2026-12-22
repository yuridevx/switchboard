package main

// keeper git — помощник учётных данных git: токен к репозиторию берётся у флота в момент вопроса, под пропуском машины. Своих ключей GitHub на
// заказанном компьютере нет; какому репозиторию токен дать, решает флот (github.token). Ставит помощника первый запуск такого компьютера:
//   [credential "https://github.com"] helper = "!…/keeper git --name <флот>", useHttpPath = true
import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"strings"
	"time"
)

// gitWait — ответ флота на вопрос о токене.
const gitWait = 30 * time.Second

// gitCredential — один вопрос git: action — get, store или erase; хранить и забывать нечего, токен живёт час и ни в какой файл не пишется.
// Отказ — причина ошибкой и quit=1 в ответе: git не спрашивает имя и пароль у терминала, которого нет.
func gitCredential(home, action string, in io.Reader, out io.Writer) error {
	if action != "get" {
		return nil
	}
	ask := map[string]string{}
	for s := bufio.NewScanner(in); s.Scan() && s.Text() != ""; {
		k, v, _ := strings.Cut(s.Text(), "=")
		ask[k] = v
	}
	token, err := gitToken(home, ask)
	if err != nil {
		fmt.Fprintln(out, "quit=1")
		return err
	}
	fmt.Fprintf(out, "username=x-access-token\npassword=%s\n", token)
	return nil
}

func gitToken(home string, ask map[string]string) (string, error) {
	repo := strings.TrimSuffix(strings.Trim(ask["path"], "/"), ".git")
	if ask["protocol"] != "https" || ask["host"] != "github.com" || repo == "" {
		return "", errors.New("токен флота — только к https://github.com/владелец/имя")
	}
	c, err := readConf(home)
	if err != nil {
		return "", fmt.Errorf("keeper.json не прочитан: %w", err)
	}
	key, _ := machineKey(home)
	if key == "" {
		return "", fmt.Errorf("в папке %s нет пропуска машины", home)
	}
	ctx, cancel := context.WithTimeout(context.Background(), gitWait)
	defer cancel()
	var r reply
	if err := postCall(ctx, c.Base, key, map[string]any{"type": "github.token", "id": "r" + newID(), "trace": "t" + newID(), "repo": repo}, &r); err != nil {
		return "", fmt.Errorf("токен к %s: флот не ответил: %w", repo, err)
	}
	if !r.OK {
		return "", fmt.Errorf("токен к %s: %s %s", repo, r.Error, r.Why)
	}
	var got struct {
		Token string `json:"token"`
	}
	if err := json.Unmarshal(r.Result, &got); err != nil || got.Token == "" {
		return "", fmt.Errorf("токен к %s: ответ флота не разобран", repo)
	}
	return got.Token, nil
}
