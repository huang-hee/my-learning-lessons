package storage

import (
	"context"
	"errors"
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

type MemoryStore struct{}

func NewMemoryStore() *MemoryStore { return &MemoryStore{} }

func (m *MemoryStore) Put(context.Context, Item) error {
	return errors.New("TODO: implement MemoryStore.Put")
}

func (m *MemoryStore) Get(context.Context, string) (Item, error) {
	return Item{}, nil
}

type AuditStore struct {
	Store Store
}

func NewAuditStore(inner Store) *AuditStore { return &AuditStore{Store: inner} }

func (a *AuditStore) Put(context.Context, Item) error {
	return errors.New("TODO: implement AuditStore.Put")
}

func (a *AuditStore) Get(ctx context.Context, id string) (Item, error) {
	return a.Store.Get(ctx, id)
}

func (a *AuditStore) Logs() []string { return nil }
