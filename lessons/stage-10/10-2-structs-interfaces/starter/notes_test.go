package notes

import "testing"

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
