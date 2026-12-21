package storage

import (
	"context"
	"errors"
	"sync"
)

var ErrNotFound = errors.New("item not found")

type Item struct {
	ID    string
	Value string
}

type Store interface {
	Put(context.Context, Item) error
	Get(context.Context, string) (Item, error)
}

type MemoryStore struct {
	mu    sync.RWMutex
	items map[string]Item
}

func NewMemoryStore() *MemoryStore { return &MemoryStore{items: make(map[string]Item)} }

func (m *MemoryStore) Put(ctx context.Context, item Item) error {
	if err := ctx.Err(); err != nil {
		return err
	}
	if item.ID == "" {
		return errors.New("item ID is required")
	}
	m.mu.Lock()
	defer m.mu.Unlock()
	m.items[item.ID] = item
	return nil
}

func (m *MemoryStore) Get(ctx context.Context, id string) (Item, error) {
	if err := ctx.Err(); err != nil {
		return Item{}, err
	}
	m.mu.RLock()
	defer m.mu.RUnlock()
	item, ok := m.items[id]
	if !ok {
		return Item{}, ErrNotFound
	}
	return item, nil
}

type AuditStore struct {
	Store Store
	mu    sync.Mutex
	logs  []string
}

func NewAuditStore(inner Store) *AuditStore { return &AuditStore{Store: inner} }

func (a *AuditStore) Put(ctx context.Context, item Item) error {
	if err := a.Store.Put(ctx, item); err != nil {
		return err
	}
	a.mu.Lock()
	a.logs = append(a.logs, item.ID)
	a.mu.Unlock()
	return nil
}

func (a *AuditStore) Get(ctx context.Context, id string) (Item, error) {
	return a.Store.Get(ctx, id)
}

func (a *AuditStore) Logs() []string {
	a.mu.Lock()
	defer a.mu.Unlock()
	return append([]string(nil), a.logs...)
}
