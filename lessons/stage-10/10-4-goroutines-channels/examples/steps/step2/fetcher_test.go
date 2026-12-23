package fetcher

import (
	"slices"
	"sync"
	"sync/atomic"
	"testing"
	"time"
)

// 这个文件是你自己的测试：在练习目录里运行 go test 就会执行它，可以随便改、随便加。
// 判题用的是课程目录 tests/ 下的另一份测试，不看这个文件。

func TestFetchAllKeepsOrder(t *testing.T) {
	fetch := func(url string) (string, error) { return "内容 " + url, nil }
	pages, err := FetchAll([]string{"/a", "/b"}, 2, fetch, nil)
	want := []Page{{URL: "/a", Body: "内容 /a"}, {URL: "/b", Body: "内容 /b"}}
	if err != nil || !slices.Equal(pages, want) {
		t.Errorf("得到 %+v, %v，期望 %+v", pages, err, want)
	}
}

// region test-together
func TestFetchAllRunsTogether(t *testing.T) {
	var arrived sync.WaitGroup
	arrived.Add(3)
	fetch := func(url string) (string, error) {
		arrived.Done()
		arrived.Wait() // 三个都到了才放行，一个接一个抓就会一直停在这里
		return url, nil
	}
	pages, err := FetchAll([]string{"/a", "/b", "/c"}, 3, fetch, nil)
	if err != nil || len(pages) != 3 {
		t.Errorf("抓到 %d 页，错误 %v，期望 3 页", len(pages), err)
	}
}

// endregion test-together

// region test-limit
func TestFetchAllStaysUnderLimit(t *testing.T) {
	var running, tooMany atomic.Int64
	fetch := func(url string) (string, error) {
		if running.Add(1) > 2 {
			tooMany.Add(1)
		}
		time.Sleep(time.Millisecond)
		running.Add(-1)
		return url, nil
	}
	if _, err := FetchAll(make([]string, 50), 2, fetch, nil); err != nil {
		t.Fatalf("返回了错误：%v", err)
	}
	if n := tooMany.Load(); n > 0 {
		t.Errorf("有 %d 次超过了上限 2", n)
	}
}

// endregion test-limit
