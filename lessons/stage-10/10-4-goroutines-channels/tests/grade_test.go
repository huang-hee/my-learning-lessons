package fetcher

import (
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"mll.local/lessonkit"
)

// gradeLimit 是一次调用最多等多久。正常情况几十毫秒就返回，留足余量给很忙的电脑。
const gradeLimit = 2 * time.Second

// gradeSettle 是「等一会儿，看它会不会多做事」的时长。
const gradeSettle = 150 * time.Millisecond

// gradeSite 是判题用的假网站，记下每个地址的抓取情况。
type gradeSite struct {
	mu            sync.Mutex
	started       []string
	running, peak int
	handle        func(url string) (string, error)
}

func (s *gradeSite) fetch(url string) (string, error) {
	s.mu.Lock()
	s.started = append(s.started, url)
	s.running++
	s.peak = max(s.peak, s.running)
	s.mu.Unlock()
	defer func() {
		s.mu.Lock()
		s.running--
		s.mu.Unlock()
	}()
	return s.handle(url)
}

func (s *gradeSite) counts() (started, running, peak int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return len(s.started), s.running, s.peak
}

// gradeWaitRunning 等到正好有 want 个地址同时在抓。
func (s *gradeSite) gradeWaitRunning(t *testing.T, note string, want int) {
	t.Helper()
	lessonkit.Eventually(t, 2*time.Second, note, fmt.Sprintf("同时有 %d 个", want), func() (bool, any) {
		_, running, _ := s.counts()
		return running >= want, fmt.Sprintf("同时只有 %d 个", running)
	})
}

func gradeURLs(n int) []string {
	urls := make([]string, n)
	for i := range urls {
		urls[i] = fmt.Sprintf("/page/%d", i)
	}
	return urls
}

type gradeOutcome struct {
	pages []Page
	err   error
}

// gradeStart 在另一个 goroutine 里调用 FetchAll，结果从返回的 channel 里取。
func gradeStart(urls []string, limit int, site *gradeSite, stop <-chan struct{}) <-chan gradeOutcome {
	done := make(chan gradeOutcome, 1)
	go func() {
		pages, err := FetchAll(urls, limit, site.fetch, stop)
		done <- gradeOutcome{pages, err}
	}()
	return done
}

func gradeWait(t *testing.T, note string, done <-chan gradeOutcome) (got gradeOutcome) {
	t.Helper()
	lessonkit.Within(t, gradeLimit, note, func() { got = <-done })
	return got
}

func TestFetchAllBounds(t *testing.T) {
	lessonkit.NoLeaks(t)
	site := &gradeSite{handle: func(url string) (string, error) { return url, nil }}
	got := gradeWait(t, "没有地址时，FetchAll 没有返回", gradeStart(nil, 3, site, nil))
	lessonkit.NoError(t, "没有地址时，FetchAll 不应当出错", got.err)
	lessonkit.Equal(t, "没有地址时，应当返回空结果", 0, len(got.pages))

	for _, limit := range []int{0, -1} {
		got = gradeWait(t, fmt.Sprintf("limit 是 %d 时，FetchAll 没有返回", limit), gradeStart(gradeURLs(3), limit, site, nil))
		lessonkit.WantError(t, fmt.Sprintf("limit 是 %d 时，应当返回错误，不能悄悄变成一个都不抓或者不限数量", limit), got.err)
	}
	started, _, _ := site.counts()
	lessonkit.Equal(t, "limit 不合法时，抓取次数应当是 0", 0, started)
}

func TestFetchAllKeepsOrder(t *testing.T) {
	lessonkit.NoLeaks(t)
	urls := gradeURLs(40)
	site := &gradeSite{}
	site.handle = func(url string) (string, error) {
		// 越靠前的越慢，按完成先后收集就会乱序
		time.Sleep(time.Duration(8-slices.Index(urls, url)%8) * time.Millisecond)
		return "内容 " + url, nil
	}
	got := gradeWait(t, "FetchAll 没有返回", gradeStart(urls, 8, site, nil))
	lessonkit.NoError(t, "全部抓取成功时，FetchAll 不应当出错", got.err)
	lessonkit.Equal(t, "结果的页数不对", len(urls), len(got.pages))
	for i, url := range urls {
		lessonkit.Equal(t, fmt.Sprintf("第 %d 个结果和第 %d 个地址对不上", i+1, i+1), Page{URL: url, Body: "内容 " + url}, got.pages[i])
	}
	slices.Sort(site.started)
	want := slices.Sorted(slices.Values(urls))
	lessonkit.Equal(t, "每个地址应当正好抓一次", want, site.started)
}

func TestFetchAllUsesLimit(t *testing.T) {
	lessonkit.NoLeaks(t)
	for _, c := range []struct{ urls, limit, want int }{{10, 3, 3}, {4, 100, 4}} {
		release := make(chan struct{})
		free := sync.OnceFunc(func() { close(release) })
		t.Cleanup(free)
		site := &gradeSite{handle: func(url string) (string, error) { <-release; return url, nil }}
		done := gradeStart(gradeURLs(c.urls), c.limit, site, nil)
		site.gradeWaitRunning(t, fmt.Sprintf("%d 个地址、limit 是 %d，抓取没有并发起来", c.urls, c.limit), c.want)
		free()
		got := gradeWait(t, "抓取都结束之后，FetchAll 没有返回", done)
		lessonkit.NoError(t, "全部抓取成功时，FetchAll 不应当出错", got.err)
	}
}

func TestFetchAllStaysUnderLimit(t *testing.T) {
	lessonkit.NoLeaks(t)
	for _, limit := range []int{1, 4} {
		site := &gradeSite{handle: func(url string) (string, error) { time.Sleep(3 * time.Millisecond); return url, nil }}
		got := gradeWait(t, "FetchAll 没有返回", gradeStart(gradeURLs(60), limit, site, nil))
		lessonkit.NoError(t, "全部抓取成功时，FetchAll 不应当出错", got.err)
		started, _, peak := site.counts()
		lessonkit.Equal(t, "60 个地址应当都抓到", 60, started)
		if peak > limit {
			lessonkit.Fail(t, "同时在抓的地址超过了上限", fmt.Sprintf("最多同时 %d 个", limit), fmt.Sprintf("同时有 %d 个", peak))
		}
	}
}

func TestFetchAllReportsFailure(t *testing.T) {
	lessonkit.NoLeaks(t)
	broken := errors.New("连接被重置")
	failNow, release := make(chan struct{}), make(chan struct{})
	free := sync.OnceFunc(func() { close(release) })
	t.Cleanup(free)
	site := &gradeSite{handle: func(url string) (string, error) {
		if url == "/page/1" {
			<-failNow
			return "", broken
		}
		<-release
		return url, nil
	}}
	done := gradeStart(gradeURLs(2), 2, site, nil)
	site.gradeWaitRunning(t, "2 个地址、limit 是 2，抓取没有并发起来", 2)
	close(failNow)
	select {
	case got := <-done:
		lessonkit.Fail(t, "/page/1 失败了，可是 /page/0 还在抓，FetchAll 就返回了，留下一个没人等的 goroutine",
			"等 /page/0 结束后再返回", fmt.Sprintf("提前返回了，错误是 %v", got.err))
	case <-time.After(gradeSettle):
	}
	free()
	got := gradeWait(t, "抓取都结束之后，FetchAll 没有返回", done)
	lessonkit.ErrorIs(t, "/page/1 抓取失败，FetchAll 应当返回它的原因", got.err, broken)
	if !strings.Contains(got.err.Error(), "/page/1") {
		lessonkit.Fail(t, "错误消息里看不出是哪个地址失败了", "消息里有 /page/1", "消息是："+got.err.Error())
	}

	// 8 个地址同时失败，反复多次：记录第一个错误的地方没有保护好，就会重复关闭 channel 或者出现竞态
	for range 100 {
		gate := make(chan struct{})
		var arrived sync.WaitGroup
		arrived.Add(8)
		go func() { arrived.Wait(); close(gate) }()
		together := &gradeSite{handle: func(string) (string, error) {
			arrived.Done()
			<-gate
			return "", broken
		}}
		got := gradeWait(t, "8 个地址同时失败时，FetchAll 没有返回", gradeStart(gradeURLs(8), 8, together, nil))
		lessonkit.ErrorIs(t, "8 个地址同时失败时，FetchAll 应当返回错误", got.err, broken)
	}
}

func TestFetchAllStopsAfterFailure(t *testing.T) {
	lessonkit.NoLeaks(t)
	broken := errors.New("连接被重置")
	failNow, release := make(chan struct{}), make(chan struct{})
	free := sync.OnceFunc(func() { close(release) })
	t.Cleanup(free)
	site := &gradeSite{handle: func(url string) (string, error) {
		if url == "/page/0" {
			<-failNow
			return "", broken
		}
		<-release
		return url, nil
	}}
	done := gradeStart(gradeURLs(20), 2, site, nil)
	site.gradeWaitRunning(t, "20 个地址、limit 是 2，抓取没有并发起来", 2)
	close(failNow)
	time.Sleep(gradeSettle)
	free()
	got := gradeWait(t, "有地址失败之后，FetchAll 没有返回", done)
	lessonkit.ErrorIs(t, "/page/0 抓取失败，FetchAll 应当返回它的原因", got.err, broken)
	started, _, _ := site.counts()
	if started != 2 {
		lessonkit.Fail(t, "20 个地址、同时抓 2 个。第一个失败时，另一个还在抓", "只抓过这 2 个，后面的不再开始", fmt.Sprintf("一共抓了 %d 个", started))
	}
}

func TestFetchAllStop(t *testing.T) {
	lessonkit.NoLeaks(t)
	closed := make(chan struct{})
	close(closed)
	for range 50 {
		site := &gradeSite{handle: func(url string) (string, error) { return url, nil }}
		got := gradeWait(t, "调用之前 stop 就关闭了，FetchAll 没有返回", gradeStart(gradeURLs(20), 4, site, closed))
		lessonkit.ErrorIs(t, "调用之前 stop 就关闭了，应当返回 ErrStopped", got.err, ErrStopped)
		started, _, _ := site.counts()
		lessonkit.Equal(t, "调用之前 stop 就关闭了，抓取次数应当是 0", 0, started)
	}

	stop, release := make(chan struct{}), make(chan struct{})
	free := sync.OnceFunc(func() { close(release) })
	t.Cleanup(free)
	site := &gradeSite{handle: func(url string) (string, error) { <-release; return url, nil }}
	done := gradeStart(gradeURLs(20), 2, site, stop)
	site.gradeWaitRunning(t, "20 个地址、limit 是 2，抓取没有并发起来", 2)
	close(stop)
	time.Sleep(gradeSettle)
	free()
	got := gradeWait(t, "抓到一半关闭 stop，已经开始的也结束了，FetchAll 没有返回", done)
	lessonkit.ErrorIs(t, "抓到一半关闭 stop，应当返回 ErrStopped", got.err, ErrStopped)
	started, _, _ := site.counts()
	if started != 2 {
		lessonkit.Fail(t, "20 个地址、同时抓 2 个，抓到一半关闭了 stop", "只抓过这 2 个，后面的不再开始", fmt.Sprintf("一共抓了 %d 个", started))
	}
}

// gradeSource 是一路正常结束的事件。
func gradeSource(name string, count int) <-chan Event {
	source := make(chan Event)
	go func() {
		defer close(source)
		for i := range count {
			source <- Event{Source: name, Text: fmt.Sprint(i)}
		}
	}()
	return source
}

func TestMergeCollectsAll(t *testing.T) {
	lessonkit.NoLeaks(t)
	// 第一路一直没有事件，不能挡住第二路
	slow, ready := make(chan Event), make(chan Event, 1)
	ready <- Event{Source: "第二路"}
	close(ready)
	lessonkit.Within(t, gradeLimit, "第一路一直没有事件时，第二路已经有的事件收不到", func() {
		out := Merge(nil, slow, ready)
		first := <-out
		lessonkit.Equal(t, "第一路一直没有事件时，应当先收到第二路的事件", Event{Source: "第二路"}, first)
		close(slow)
		for range out {
		}
	})

	for _, counts := range [][]int{{}, {0}, {50, 1, 0, 120}} {
		var sources []<-chan Event
		want := 0
		for i, count := range counts {
			sources = append(sources, gradeSource(fmt.Sprint("来源", i), count))
			want += count
		}
		got := map[Event]int{}
		lessonkit.Within(t, gradeLimit, fmt.Sprintf("%d 路事件都关闭了，Merge 的输出没有关闭", len(counts)), func() {
			for event := range Merge(nil, sources...) {
				got[event]++
			}
		})
		lessonkit.Equal(t, fmt.Sprintf("%d 路事件合起来，收到的不同事件数不对", len(counts)), want, len(got))
		for event, times := range got {
			lessonkit.Equal(t, fmt.Sprintf("事件 %+v 应当只收到一次", event), 1, times)
		}
	}
}

func TestMergeStops(t *testing.T) {
	lessonkit.NoLeaks(t)
	stop := make(chan struct{})
	busy := make(chan Event, 10) // 一直有事件，没人接收时会卡在发送
	for range 10 {
		busy <- Event{Source: "忙"}
	}
	quiet := make(chan Event) // 一直没有事件，也不关闭，会卡在接收
	var out <-chan Event
	lessonkit.Within(t, gradeLimit, "Merge 应当马上返回 channel，在后台转发，它却一直没有返回", func() { out = Merge(stop, quiet, busy) })
	lessonkit.Within(t, gradeLimit, "有事件时，从 Merge 的输出里收不到", func() {
		if _, ok := <-out; !ok {
			lessonkit.Fail(t, "还有来源没关闭，Merge 的输出就关闭了", "收到一条事件", "输出已经关闭，一条都没有")
		}
	})
	time.Sleep(20 * time.Millisecond) // 让转发的 goroutine 停在各自的等待上
	close(stop)
	lessonkit.Within(t, gradeLimit, "stop 关闭之后，Merge 的输出没有关闭", func() {
		for range out {
		}
	})
	// 接收方直接走掉、不再读输出，留下的 goroutine 由 NoLeaks 检查
	abandoned := make(chan struct{})
	more := make(chan Event, 1)
	more <- Event{Source: "没人收"}
	Merge(abandoned, more, quiet)
	time.Sleep(20 * time.Millisecond)
	close(abandoned)
}
