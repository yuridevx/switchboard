// holder — программа держателя: тот же код, что у команды `keeper hold`, отдельным файлом. Файл меняется только с кодом держателя: правка
// Keeper его не трогает.
package main

import (
	"os"

	"switchboard/keeper/hold"
)

func main() { os.Exit(hold.Run(os.Args[1:])) }
