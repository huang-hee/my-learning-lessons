package notes

import (
	"errors"
	"slices"
	"strconv"
	"sync"
	"testing"
)

// 这个文件是你自己的测试：在练习目录里运行 go test 就会执行它，可以随便改、随便加。
// 判题用的是课程目录 tests/ 下的另一份测试，不看这个文件。

func TestMemoryStoreReadsBack(t *testing.T) {
	store := NewMemoryStore()
	if err := store.Put(Note{ID: "n1", Title: "差旅报销"}); err != nil {
		t.Fatalf("Put 返回了错误：%v", err)
	}
	got, err := store.Get("n1")
	if err != nil {
		t.Fatalf("Get 返回了错误：%v", err)
	}
	if got.Title != "差旅报销" {
		t.Errorf("读回的标题是 %q，期望 %q", got.Title, "差旅报销")
	}
}

// region test-copy
func TestMemoryStoreKeepsItsOwnTags(t *testing.T) {
	store := NewMemoryStore()
	note := Note{ID: "n1", Tags: []string{"制度"}}
	if err := store.Put(note); err != nil {
		t.Fatalf("Put 返回了错误：%v", err)
	}
	note.Tags[0] = "被改掉了"

	got, err := store.Get("n1")
	if err != nil {
		t.Fatalf("Get 返回了错误：%v", err)
	}
	if !slices.Equal(got.Tags, []string{"制度"}) {
		t.Errorf("外面改了 Tags，存着的笔记变成了 %v", got.Tags)
	}
}

// endregion test-copy

// region test-race
func TestMemoryStoreConcurrently(t *testing.T) {
	store := NewMemoryStore()
	var wg sync.WaitGroup
	for i := range 100 {
		wg.Add(1)
		go func() {
			defer wg.Done()
			id := strconv.Itoa(i)
			if err := store.Put(Note{ID: id}); err != nil {
				t.Errorf("Put 返回了错误：%v", err)
			}
			if _, err := store.Get(id); err != nil {
				t.Errorf("Get 返回了错误：%v", err)
			}
		}()
	}
	wg.Wait()
}

// endregion test-race

// region test-rename
// brokenStore 是测试用的假存储：读得到，写不进。
type brokenStore struct{ err error }

func (b brokenStore) Get(id string) (Note, error) { return Note{ID: id}, nil }
func (b brokenStore) Put(Note) error              { return b.err }

func TestRenameReturnsPutError(t *testing.T) {
	full := errors.New("磁盘满了")
	if err := Rename(brokenStore{full}, "n1", "新标题"); !errors.Is(err, full) {
		t.Errorf("Rename 返回 %v，期望 %v", err, full)
	}
}

// endregion test-rename

// region test-audit
func TestAuditStoreRecordsOnlySuccess(t *testing.T) {
	audit := NewAuditStore(NewMemoryStore())
	if err := audit.Put(Note{ID: "n1"}); err != nil {
		t.Fatalf("Put 返回了错误：%v", err)
	}
	if ids := audit.Written(); !slices.Equal(ids, []string{"n1"}) {
		t.Errorf("写入 n1 之后，记录是 %v，期望 [n1]", ids)
	}

	audit = NewAuditStore(brokenStore{errors.New("磁盘满了")})
	if err := audit.Put(Note{ID: "n1"}); err == nil {
		t.Error("底层写入失败，AuditStore.Put 却返回了 nil")
	}
	if ids := audit.Written(); len(ids) != 0 {
		t.Errorf("写入失败却记下了 %v", ids)
	}
}

// endregion test-audit
