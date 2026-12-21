package main

import (
	"errors"
	lesson "example.com/go-errors"
	"fmt"
)

func main() {
	_, err := lesson.FindUser(map[string]string{}, "missing")
	fmt.Println("not found:", errors.Is(err, lesson.ErrNotFound))
	err = lesson.SafeCall(func() error { panic("demo") })
	fmt.Println("panic recovered:", errors.Is(err, lesson.ErrPanic))
}
