package fetcher

import (
	"errors"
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

// region test-stop
func TestFetchAllStopsEarly(t *testing.T) {
	broken := errors.New("连接被重置")
	var calls atomic.Int64
	fetch := func(string) (string, error) {
		calls.Add(1)
		return "", broken
	}
	_, err := FetchAll(make([]string, 100), 1, fetch, nil)
	if !errors.Is(err, broken) || calls.Load() != 1 {
		t.Errorf("第一个就失败了：抓了 %d 次，认得出原因：%t", calls.Load(), errors.Is(err, broken))
	}

	calls.Store(0)
	stop := make(chan struct{})
	close(stop)
	_, err = FetchAll(make([]string, 100), 4, fetch, stop)
	if !errors.Is(err, ErrStopped) || calls.Load() != 0 {
		t.Errorf("事先就叫停了：抓了 %d 次，是 ErrStopped：%t", calls.Load(), errors.Is(err, ErrStopped))
	}
}

// endregion test-stop

// region test-merge
func TestMerge(t *testing.T) {
	a, b := make(chan Event, 2), make(chan Event, 1)
	a <- Event{"搜索", "1"}
	a <- Event{"搜索", "2"}
	b <- Event{"数据库", "1"}
	close(a)
	close(b)
	count := 0
	for range Merge(nil, a, b) {
		count++
	}
	if count != 3 {
		t.Errorf("收到 %d 条，期望 3 条", count)
	}

	stop := make(chan struct{})
	out := Merge(stop, make(chan Event)) // 这一路永远没有事件，也不关闭
	close(stop)
	if _, ok := <-out; ok {
		t.Error("没有事件，却收到了一条")
	}
}

// endregion test-merge
