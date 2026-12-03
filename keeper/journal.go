package main

// Папка флота на машине: keeper.json и machine.key; журнал — пакет keeper/journal.
//   keeper.json — { base, machine, node }: адрес флота, имя машины, путь к Node.
//   machine.key — пропуск машины флот:номер:секрет.
import (
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
)

// conf — keeper.json.
type conf struct {
	Base    string `json:"base"`
	Machine string `json:"machine"`
	Node    string `json:"node"`
}

// readConf — keeper.json; файла нет — пустой.
func readConf(home string) (conf, error) {
	var c conf
	b, err := os.ReadFile(filepath.Join(home, "keeper.json"))
	if os.IsNotExist(err) {
		return c, nil
	}
	if err == nil {
		err = json.Unmarshal(b, &c)
	}
	return c, err
}

func (c conf) write(home string) error {
	b, _ := json.MarshalIndent(c, "", "  ")
	return writeFile(filepath.Join(home, "keeper.json"), append(b, '\n'))
}

// passFleet — флот пропуска или приглашения флот:номер:секрет; не той формы — пусто.
func passFleet(key string) string {
	p := strings.Split(key, ":")
	if len(p) != 3 || !simpleName(p[0]) || p[1] == "" || len(p[2]) < 16 {
		return ""
	}
	return p[0]
}

// machineKey — пропуск машины и его флот; файла нет — пусто.
func machineKey(home string) (key, fleet string) {
	b, _ := os.ReadFile(filepath.Join(home, "machine.key"))
	key = strings.TrimSpace(string(b))
	return key, passFleet(key)
}

// writeFile — файл целиком через временный рядом: читатель не видит половины.
func writeFile(path string, b []byte) error {
	os.MkdirAll(filepath.Dir(path), 0o700)
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
