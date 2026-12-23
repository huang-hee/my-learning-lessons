// demo 用同一段业务代码，先后跑在两种存储上。这个文件不用改。
package main

import (
	"errors"
	"fmt"

	notes "lesson/10-2-structs-interfaces"
)

// region business
// business 只认识 notes.Store 接口，不知道背后是哪一种存储。
func business(store notes.Store) {
	draft := notes.Note{ID: "n1", Title: "差旅报销", Tags: []string{"制度"}}
	if err := store.Put(draft); err != nil {
		fmt.Println("  写入失败：", err)
		return
	}
	draft.Tags[0] = "被外面改掉了"

	if err := notes.Rename(store, "n1", "差旅报销标准"); err != nil {
		fmt.Println("  改标题失败：", err)
		return
	}
	note, err := store.Get("n1")
	fmt.Printf("  读回 %+v，错误 %v\n", note, err)

	_, err = store.Get("n2")
	fmt.Printf("  读 n2：%v，是 ErrNotFound 吗：%v\n", err, errors.Is(err, notes.ErrNotFound))
}

// endregion business

// region main
func main() {
	fmt.Println("① MemoryStore")
	business(notes.NewMemoryStore())

	fmt.Println("② AuditStore 包着 MemoryStore")
	audit := notes.NewAuditStore(notes.NewMemoryStore())
	business(audit)
	fmt.Println("  写入记录：", audit.Written())
}

// endregion main
