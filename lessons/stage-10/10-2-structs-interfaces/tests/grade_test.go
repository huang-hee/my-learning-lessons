package notes

import (
	"errors"
	"fmt"
	"slices"
	"sync"
	"testing"
	"time"

	"mll.local/lessonkit"
)

// gradeStore 是判题自己的存储，用来确认练习代码只依赖 Store 接口。
type gradeStore struct {
	mu     sync.Mutex
	notes  map[string]Note
	getErr error
	putErr error
}

func newGradeStore(notes ...Note) *gradeStore {
	store := &gradeStore{notes: map[string]Note{}}
	for _, note := range notes {
		store.notes[note.ID] = note
	}
	return store
}

func (f *gradeStore) Put(note Note) error {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.putErr != nil {
		return f.putErr
	}
	f.notes[note.ID] = note
	return nil
}

func (f *gradeStore) Get(id string) (Note, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if f.getErr != nil {
		return Note{}, f.getErr
	}
	note, ok := f.notes[id]
	if !ok {
		return Note{}, ErrNotFound
	}
	return note, nil
}

func gradePut(t *testing.T, store Store, note Note) {
	t.Helper()
	lessonkit.NoError(t, fmt.Sprintf("写入笔记 %q 不应当出错", note.ID), store.Put(note))
}

func gradeGet(t *testing.T, store Store, id string) Note {
	t.Helper()
	note, err := store.Get(id)
	lessonkit.NoError(t, fmt.Sprintf("读取笔记 %q 不应当出错", id), err)
	return note
}

func TestMemoryStoreRoundTrip(t *testing.T) {
	store := NewMemoryStore()
	first := Note{ID: "n1", Title: "差旅报销", Tags: []string{"制度", "财务"}}
	second := Note{ID: "n2", Title: "请假流程", Tags: []string{"人事"}}
	gradePut(t, store, first)
	gradePut(t, store, second)
	lessonkit.Equal(t, "读回的笔记 n1 和写入的不一样", first, gradeGet(t, store, "n1"))
	lessonkit.Equal(t, "读回的笔记 n2 和写入的不一样", second, gradeGet(t, store, "n2"))

	updated := Note{ID: "n1", Title: "差旅报销标准", Tags: []string{"制度"}}
	gradePut(t, store, updated)
	lessonkit.Equal(t, "用同一个 ID 再写一次，应当覆盖原来的笔记", updated, gradeGet(t, store, "n1"))

	if _, err := NewMemoryStore().Get("n1"); err == nil {
		lessonkit.Fail(t, "两个 MemoryStore 共用了同一份数据", "新建的 MemoryStore 是空的", "在新建的 MemoryStore 里读到了另一个存储写入的 n1")
	}
}

func TestMemoryStoreErrors(t *testing.T) {
	store := NewMemoryStore()
	gradePut(t, store, Note{ID: "n1", Title: "差旅报销"})

	_, err := store.Get("n2")
	lessonkit.ErrorIs(t, "读取没有写入过的笔记 n2，应当返回 ErrNotFound", err, ErrNotFound)

	lessonkit.WantError(t, "写入 ID 为空的笔记应当返回 error", store.Put(Note{Title: "没有 ID"}))
	_, err = store.Get("")
	lessonkit.ErrorIs(t, "ID 为空的笔记没有写进去，读取它应当返回 ErrNotFound", err, ErrNotFound)
}

func TestMemoryStoreCopiesTags(t *testing.T) {
	store := NewMemoryStore()
	want := []string{"制度", "财务"}
	note := Note{ID: "n1", Tags: slices.Clone(want)}
	gradePut(t, store, note)

	note.Tags[0] = "写入之后改的"
	lessonkit.Equal(t, "写入之后改动自己手里的 Tags，存着的笔记跟着变了", want, gradeGet(t, store, "n1").Tags)

	got := gradeGet(t, store, "n1")
	got.Tags[1] = "读出之后改的"
	lessonkit.Equal(t, "改动 Get 返回的 Tags，存着的笔记跟着变了", want, gradeGet(t, store, "n1").Tags)
}

const (
	gradeWorkers = 8
	gradeRounds  = 200
)

// gradeTogether 让 gradeWorkers 个 goroutine 同时开始，每个执行 gradeRounds 次 work，返回遇到的第一个错误。
func gradeTogether(t *testing.T, note string, work func(worker, round int) error) error {
	t.Helper()
	errs := make(chan error, gradeWorkers)
	lessonkit.Within(t, 4*time.Second, note, func() {
		start := make(chan struct{})
		var wg sync.WaitGroup
		for w := range gradeWorkers {
			wg.Add(1)
			go func() {
				defer wg.Done()
				<-start
				for r := range gradeRounds {
					if err := work(w, r); err != nil {
						errs <- err
						return
					}
				}
			}()
		}
		close(start)
		wg.Wait()
	})
	close(errs)
	return <-errs
}

func TestMemoryStoreConcurrent(t *testing.T) {
	store := NewMemoryStore()
	gradePut(t, store, Note{ID: "shared", Title: "0"})
	err := gradeTogether(t, "多个 goroutine 同时读写 MemoryStore 时卡住了", func(w, r int) error {
		id := fmt.Sprintf("%d-%d", w, r)
		if err := store.Put(Note{ID: id, Title: id}); err != nil {
			return err
		}
		if err := store.Put(Note{ID: "shared", Title: id}); err != nil {
			return err
		}
		_, err := store.Get("shared")
		return err
	})
	lessonkit.NoError(t, "多个 goroutine 同时读写时不应当出错", err)

	missing := 0
	for w := range gradeWorkers {
		for r := range gradeRounds {
			id := fmt.Sprintf("%d-%d", w, r)
			if note, err := store.Get(id); err != nil || note.Title != id {
				missing++
			}
		}
	}
	lessonkit.Equal(t, "多个 goroutine 同时写入之后，有笔记丢了", 0, missing)
}

func TestRenameWorksWithAnyStore(t *testing.T) {
	store := newGradeStore(Note{ID: "n1", Title: "旧标题", Tags: []string{"制度"}}, Note{ID: "n2", Title: "另一条"})
	lessonkit.NoError(t, "用判题自己写的一种 Store 调用 Rename 不应当出错", Rename(store, "n1", "新标题"))
	lessonkit.Equal(t, "Rename 之后 n1 应当只有标题变了", Note{ID: "n1", Title: "新标题", Tags: []string{"制度"}}, store.notes["n1"])
	lessonkit.Equal(t, "Rename 不应当动别的笔记", Note{ID: "n2", Title: "另一条"}, store.notes["n2"])

	lessonkit.ErrorIs(t, "笔记不存在时，Rename 应当把 Get 的错误返回出来", Rename(store, "没有", "新标题"), ErrNotFound)
	lessonkit.Equal(t, "笔记不存在时，Rename 不应当新建一条", 2, len(store.notes))

	store.putErr = errors.New("磁盘满了")
	lessonkit.ErrorIs(t, "写入失败时，Rename 应当把 Put 的错误返回出来", Rename(store, "n1", "再改一次"), store.putErr)
}

func TestAuditStoreDelegates(t *testing.T) {
	inner := newGradeStore(Note{ID: "old", Title: "包装之前就有的"})
	audit := NewAuditStore(inner)
	var store Store = audit
	lessonkit.Equal(t, "包装之前就在底层存储里的笔记，通过 AuditStore 也应当读得到", "包装之前就有的", gradeGet(t, store, "old").Title)

	gradePut(t, store, Note{ID: "n1", Title: "差旅报销"})
	lessonkit.Equal(t, "通过 AuditStore 写入的笔记没有进到底层存储", Note{ID: "n1", Title: "差旅报销"}, inner.notes["n1"])

	inner.notes["n1"] = Note{ID: "n1", Title: "底层改过的"}
	lessonkit.Equal(t, "底层存储里的笔记变了，AuditStore 读到的还是旧的", "底层改过的", gradeGet(t, store, "n1").Title)

	_, err := store.Get("没有")
	lessonkit.ErrorIs(t, "底层读不到时，AuditStore 应当返回底层的错误", err, ErrNotFound)
}

func TestAuditStoreRecordsSuccess(t *testing.T) {
	inner := newGradeStore()
	audit := NewAuditStore(inner)
	for _, id := range []string{"n2", "n1", "n2"} {
		gradePut(t, audit, Note{ID: id})
	}
	want := []string{"n2", "n1", "n2"}
	lessonkit.Equal(t, "依次写入 n2、n1、n2 之后，Written 的结果不对", want, audit.Written())

	inner.putErr = errors.New("磁盘满了")
	lessonkit.ErrorIs(t, "底层写入失败时，AuditStore.Put 应当返回底层的错误", audit.Put(Note{ID: "n3"}), inner.putErr)
	lessonkit.Equal(t, "n3 写入失败了，不应当出现在记录里", want, audit.Written())
}

func TestWrittenReturnsCopy(t *testing.T) {
	audit := NewAuditStore(newGradeStore())
	for _, id := range []string{"n1", "n2", "n3"} {
		gradePut(t, audit, Note{ID: id})
	}
	ids := audit.Written()
	lessonkit.Equal(t, "写入三条之后，Written 应当有三个 ID", []string{"n1", "n2", "n3"}, ids)
	ids[0] = "被外面改掉了"
	_ = append(ids[:1], "追加的")
	lessonkit.Equal(t, "改动 Written 返回的切片之后，AuditStore 里的记录跟着变了", []string{"n1", "n2", "n3"}, audit.Written())
}

func TestAuditStoreConcurrent(t *testing.T) {
	audit := NewAuditStore(newGradeStore())
	err := gradeTogether(t, "多个 goroutine 同时通过 AuditStore 写入时卡住了", func(w, r int) error {
		err := audit.Put(Note{ID: fmt.Sprintf("%d-%d", w, r)})
		if r%50 == 0 {
			audit.Written()
		}
		return err
	})
	lessonkit.NoError(t, "多个 goroutine 同时写入时不应当出错", err)
	ids := audit.Written()
	lessonkit.Equal(t, fmt.Sprintf("%d 个 goroutine 各写入 %d 次之后，记录的条数不对", gradeWorkers, gradeRounds), gradeWorkers*gradeRounds, len(ids))
	slices.Sort(ids)
	lessonkit.Equal(t, "每个 ID 应当正好记一次", gradeWorkers*gradeRounds, len(slices.Compact(ids)))
}
