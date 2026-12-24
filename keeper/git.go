package main

// keeper git — помощник учётных данных git: токен к репозиторию берётся у флота в момент вопроса, под пропуском машины. Своих ключей GitHub на
// заказанном компьютере нет; какому репозиторию токен дать, решает флот (github.token). Ставит помощника первый запуск такого компьютера:
//   [credential "https://github.com"] helper = "!…/keeper git --name <флот>", useHttpPath = true
import (
	"bufio"
	"errors"
	"fmt"
	"io"
	"strings"
)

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
	c, err := machineCaller(home)
	if err != nil {
		return "", err
	}
	var got struct {
		Token string `json:"token"`
	}
	if err := c.ask(map[string]any{"type": "github.token", "repo": repo}, &got); err != nil {
		return "", fmt.Errorf("токен к %s: %w", repo, err)
	}
	if got.Token == "" {
		return "", fmt.Errorf("токен к %s: ответ флота без токена", repo)
	}
	return got.Token, nil
}
