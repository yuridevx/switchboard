// holder — программа держателя отдельным файлом. Файл меняется только с кодом держателя: правка
// Keeper его не трогает.
package main

import (
	"os"

	"switchboard/keeper/hold"
)

func main() { os.Exit(hold.Run(os.Args[1:])) }
