// demo 把几层代码接起来：读参数、读文件、换成状态码、运行工具。这个文件不用改。
package main

import (
	"errors"
	"fmt"
	"log"
	"os"
	"path/filepath"

	notes "lesson/10-3-error-handling"
)

// region show
// show 是最外层：错误在这里处理一次，用户看状态码，日志里留完整的原因。
func show(store *notes.FileStore, id, rawLimit string) {
	note, err := load(store, id, rawLimit)
	status := notes.StatusFor(err)
	fmt.Printf("GET /notes/%s?limit=%s → %d %s\n", id, rawLimit, status, note.Title)
	if err != nil {
		fmt.Println("  日志：", err)
	}
}

func load(store *notes.FileStore, id, rawLimit string) (notes.Note, error) {
	if _, err := notes.ParseLimit(rawLimit); err != nil {
		return notes.Note{}, fmt.Errorf("检查参数：%w", err)
	}
	return store.Get(id)
}

// endregion show

// fullDisk 模拟写满的磁盘：写入时先放进缓冲区，关闭时才发现写不下。
type fullDisk struct{}

func (fullDisk) Write(p []byte) (int, error) { return len(p), nil }
func (fullDisk) Close() error                { return errors.New("磁盘空间不足") }

func main() {
	log.SetFlags(0)
	if err := run(); err != nil {
		log.Fatal(err)
	}
}

func run() error {
	dir, err := os.MkdirTemp("", "notes-")
	if err != nil {
		return err
	}
	defer os.RemoveAll(dir) // 临时目录删不掉也不影响结果，这里不看它的错误

	fmt.Println("① 保存")
	file, err := os.Create(filepath.Join(dir, "n1.json"))
	if err != nil {
		return err
	}
	fmt.Println("  写进文件：", notes.SaveNote(file, notes.Note{ID: "n1", Title: "差旅报销标准"}))
	fmt.Println("  写进满了的磁盘：", notes.SaveNote(fullDisk{}, notes.Note{ID: "n2"}))

	fmt.Println("② 读取")
	if err := os.WriteFile(filepath.Join(dir, "bad.json"), []byte(`{"id": "bad", "ti`), 0o600); err != nil {
		return err
	}
	store := notes.NewFileStore(os.DirFS(dir))
	show(store, "n1", "10")
	show(store, "n1", "很多")
	show(store, "n9", "10")
	show(store, "bad", "10")

	fmt.Println("③ 运行工具")
	result, err := notes.RunTool("搜索", func() (string, error) { return "找到 3 条", nil })
	fmt.Printf("  %q，错误 %v\n", result, err)
	result, err = notes.RunTool("取第一条", func() (string, error) {
		var found []string
		return found[0], nil
	})
	fmt.Printf("  %q，错误 %v\n", result, err)
	fmt.Println("  进程还在运行")
	return nil
}
