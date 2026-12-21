package main

import (
	"fmt"
	"os"

	lesson "example.com/go-testing-pprof"
)

func main() {
	file, err := os.Create("cpu.prof")
	if err != nil {
		panic(err)
	}
	defer file.Close()
	if err := lesson.CaptureCPU(file, func() {
		for i := 0; i < 500_000; i++ {
			_ = i * i
		}
	}); err != nil {
		panic(err)
	}
	fmt.Println("wrote cpu.prof")
}
