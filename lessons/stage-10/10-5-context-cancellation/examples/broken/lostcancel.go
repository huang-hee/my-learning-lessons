//go:build ignore

package main

import (
	"context"
	"fmt"
	"time"
)

// region code
func load(id string) error {
	ctx, cancel := context.WithTimeout(context.Background(), time.Second)
	if id == "" {
		return fmt.Errorf("缺少 id")
	}
	defer cancel()
	return ctx.Err()
}

// endregion code

func main() { fmt.Println(load("")) }
