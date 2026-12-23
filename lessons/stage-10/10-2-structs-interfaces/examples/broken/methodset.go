//go:build ignore

// region code
package main

type Store interface {
	Get(id string) string
}

type MemoryStore struct {
	notes map[string]string
}

func (s *MemoryStore) Get(id string) string { return s.notes[id] }

func main() {
	var a Store = &MemoryStore{} // 指针有这个方法
	var b Store = MemoryStore{}  // 值没有
	_, _ = a, b
}

// endregion code
