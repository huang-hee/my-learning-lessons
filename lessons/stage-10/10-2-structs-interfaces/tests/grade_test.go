package storage

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"testing"
)

type mapStore struct{ values map[string]Item }

func (m *mapStore) Put(_ context.Context, item Item) error {
	if m.values == nil {
		m.values = map[string]Item{}
	}
	m.values[item.ID] = item
	return nil
}
func (m *mapStore) Get(_ context.Context, id string) (Item, error) {
	item, ok := m.values[id]
	if !ok {
		return Item{}, ErrNotFound
	}
	return item, nil
}

func TestItemKeepsFields(t *testing.T) {
	item := Item{ID: "a", Value: "alpha"}
	if item.ID != "a" || item.Value != "alpha" {
		t.Fatalf("期望：字段原样保存\n实际：%+v", item)
	}
}

func TestStoreInterfaceAcceptsAlternative(t *testing.T) {
	var store Store = &mapStore{}
	if err := store.Put(context.Background(), Item{ID: "a", Value: "alpha"}); err != nil {
		t.Fatalf("期望：替代实现可写入\n实际：%v", err)
	}
	got, err := store.Get(context.Background(), "a")
	if err != nil || got.Value != "alpha" {
		t.Fatalf("期望：接口能读回替代实现的数据\n实际：item=%+v error=%v", got, err)
	}
}

func TestMemoryStoreRoundTrip(t *testing.T) {
	store := NewMemoryStore()
	want := Item{ID: "a", Value: "alpha"}
	if err := store.Put(context.Background(), want); err != nil {
		t.Fatalf("期望：Put 成功\n实际：%v", err)
	}
	got, err := store.Get(context.Background(), "a")
	if err != nil || got != want {
		t.Fatalf("期望：Get 返回写入的 Item\n实际：item=%+v error=%v", got, err)
	}
}

func TestMemoryStoreMissingReturnsErrNotFound(t *testing.T) {
	_, err := NewMemoryStore().Get(context.Background(), "missing")
	if !errors.Is(err, ErrNotFound) {
		t.Fatalf("期望：缺失键返回 ErrNotFound\n实际：%v", err)
	}
}

func TestMemoryStoreHonorsCanceledContext(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if err := NewMemoryStore().Put(ctx, Item{ID: "a"}); !errors.Is(err, context.Canceled) {
		t.Fatalf("期望：取消后的 Put 返回 context.Canceled\n实际：%v", err)
	}
}

func TestEmbeddedAuditStoreDelegates(t *testing.T) {
	store := NewAuditStore(NewMemoryStore())
	item := Item{ID: "a", Value: "alpha"}
	if err := store.Put(context.Background(), item); err != nil {
		t.Fatalf("期望：嵌入的 Store 能完成 Put\n实际：%v", err)
	}
	got, err := store.Get(context.Background(), "a")
	if err != nil || got != item {
		t.Fatalf("期望：AuditStore 委托 Get\n实际：item=%+v error=%v", got, err)
	}
	if logs := store.Logs(); len(logs) != 1 || logs[0] != "a" {
		t.Fatalf("期望：记录一次 a 的审计日志\n实际：%v", logs)
	}
}

func TestMemoryStoreSupportsConcurrentAccess(t *testing.T) {
	store := NewMemoryStore()
	var wg sync.WaitGroup
	for i := 0; i < 20; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			id := fmt.Sprintf("%d", i)
			if err := store.Put(context.Background(), Item{ID: id, Value: id}); err != nil {
				t.Errorf("Put %s: %v", id, err)
			}
		}(i)
	}
	wg.Wait()
	for i := 0; i < 20; i++ {
		id := fmt.Sprintf("%d", i)
		if _, err := store.Get(context.Background(), id); err != nil {
			t.Errorf("Get %s: %v", id, err)
		}
	}
}
