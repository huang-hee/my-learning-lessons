// Package notes 保存笔记：一个存储接口，加上它的几种实现。
package notes

import (
	"errors"
	"fmt"
	"slices"
	"sync"
)

// region types
// ErrNotFound 表示没有这个 ID 的笔记，调用方用 errors.Is 判断。
var ErrNotFound = errors.New("笔记不存在")

// Note 是一条笔记。
type Note struct {
	ID    string
	Title string
	Tags  []string
}

// Store 是业务代码对存储的全部要求。
type Store interface {
	Put(note Note) error
	Get(id string) (Note, error)
}

// endregion types

// region memory-type
// MemoryStore 把笔记存在内存里，可以被多个 goroutine 同时使用。
type MemoryStore struct {
	mu    sync.RWMutex
	notes map[string]Note
}

// NewMemoryStore 创建一个空的 MemoryStore。
func NewMemoryStore() *MemoryStore {
	return &MemoryStore{notes: make(map[string]Note)}
}

// 编译期检查：*MemoryStore 少了 Store 要求的方法，这一行就编译不过。
var _ Store = (*MemoryStore)(nil)

// endregion memory-type

// region memory-methods
// Put 写入一条笔记，ID 相同就覆盖。
func (s *MemoryStore) Put(note Note) error {
	if note.ID == "" {
		return errors.New("笔记的 ID 不能为空")
	}
	note.Tags = slices.Clone(note.Tags)

	s.mu.Lock()
	defer s.mu.Unlock()
	s.notes[note.ID] = note
	return nil
}

// Get 读取一条笔记，没有时返回 ErrNotFound。
func (s *MemoryStore) Get(id string) (Note, error) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	note, ok := s.notes[id]
	if !ok {
		return Note{}, fmt.Errorf("%w：%q", ErrNotFound, id)
	}
	note.Tags = slices.Clone(note.Tags)
	return note, nil
}

// endregion memory-methods

// region rename
// Rename 修改标题，其他字段不变。
func Rename(store Store, id, title string) error {
	note, err := store.Get(id)
	if err != nil {
		return err
	}
	note.Title = title
	return store.Put(note)
}

// endregion rename

// region audit-type
// AuditStore 包住任意一个 Store，记下成功写入的 ID。
type AuditStore struct {
	Store

	mu  sync.Mutex
	ids []string
}

// NewAuditStore 给 inner 加上写入记录。
func NewAuditStore(inner Store) *AuditStore {
	return &AuditStore{Store: inner}
}

// endregion audit-type

// region audit-methods
// Put 写入成功后记下 ID；写入失败时什么都不记，原样返回错误。
func (a *AuditStore) Put(note Note) error {
	if err := a.Store.Put(note); err != nil {
		return err
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	a.ids = append(a.ids, note.ID)
	return nil
}

// Written 按写入顺序返回成功写入过的 ID。
func (a *AuditStore) Written() []string {
	a.mu.Lock()
	defer a.mu.Unlock()
	return slices.Clone(a.ids)
}

// endregion audit-methods
