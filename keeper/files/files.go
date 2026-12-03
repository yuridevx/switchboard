// Package files — запись файла папки флота: одна для Keeper и держателей.
package files

import (
	"os"
	"path/filepath"
)

// Write — файл целиком через временный рядом: читатель не видит половины.
func Write(path string, b []byte) error {
	os.MkdirAll(filepath.Dir(path), 0o700)
	tmp := path + ".tmp"
	if err := os.WriteFile(tmp, b, 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, path)
}
