//go:build ignore

// region code
package main

import (
	"fmt"
	"sync"
)

type Counter struct {
	mu sync.Mutex
	n  int
}

func (c Counter) Add() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.n++
}

func main() {
	var counter Counter
	counter.Add()
	fmt.Println(counter.n)
}

// endregion code
