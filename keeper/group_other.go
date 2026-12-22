//go:build !linux

package main

// Групп ОС, которые ведёт Keeper, вне Linux нет: на Windows программу держит задание, на macOS — группа процессов.
func ownGroup() string        { return "" }
func (k *Keeper) openPlaces() {}
