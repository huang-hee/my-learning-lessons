package notes

import (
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
