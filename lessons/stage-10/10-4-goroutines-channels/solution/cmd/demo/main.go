// demo 抓取本机的一个临时服务，再把几路事件合成一路。这个文件不用改。
package main

import (
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"sync"
	"time"

	fetcher "lesson/10-4-goroutines-channels"
)

// region site
// site 是本机的临时网站：每个请求处理 50 毫秒，记下收到几个、同时最多几个。
type site struct {
	mu                      sync.Mutex
	received, running, peak int
}

func (s *site) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	s.change(1)
	defer s.change(-1)
	time.Sleep(50 * time.Millisecond)
	if r.URL.Path == "/3" && r.URL.Query().Has("fail") {
		http.Error(w, "服务端出错", http.StatusInternalServerError)
		return
	}
	fmt.Fprint(w, "内容", r.URL.Path)
}

func (s *site) change(delta int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.running += delta
	s.peak = max(s.peak, s.running)
	if delta > 0 {
		s.received++
	}
}

func (s *site) counts() (received, peak int) {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.received, s.peak
}

// endregion site

// region fetch
var client = &http.Client{Timeout: 5 * time.Second}

func fetch(url string) (string, error) {
	response, err := client.Get(url)
	if err != nil {
		return "", err
	}
	defer response.Body.Close() // 只读，关闭失败不影响结果
	if response.StatusCode != http.StatusOK {
		return "", fmt.Errorf("状态码 %d", response.StatusCode)
	}
	body, err := io.ReadAll(response.Body)
	return string(body), err
}

// endregion fetch

// run 启动一个新的 site，抓 12 个地址，打印服务端看到的情况。
func run(name string, limit int, query string, stop <-chan struct{}) {
	pageSite := &site{}
	server := httptest.NewServer(pageSite)
	defer server.Close()
	var urls []string
	for i := range 12 {
		urls = append(urls, fmt.Sprintf("%s/%d%s", server.URL, i+1, query))
	}

	start := time.Now()
	pages, err := fetcher.FetchAll(urls, limit, fetch, stop)
	received, peak := pageSite.counts()
	fmt.Printf("%s：用时 %.2f 秒，服务端收到 %d 个，同时最多 %d 个，拿到 %d 页\n",
		name, time.Since(start).Seconds(), received, peak, len(pages))
	if err != nil {
		if errors.Is(err, fetcher.ErrStopped) {
			fmt.Println("  是被叫停的")
		}
		fmt.Println("  错误：", err)
	}
}

// emit 每隔 gap 发一条事件，发完 count 条就关闭。
func emit(source string, gap time.Duration, count int) <-chan fetcher.Event {
	events := make(chan fetcher.Event)
	go func() {
		defer close(events)
		for i := range count {
			time.Sleep(gap)
			events <- fetcher.Event{Source: source, Text: fmt.Sprintf("第 %d 条", i+1)}
		}
	}()
	return events
}

func main() {
	fmt.Println("① 抓 12 个地址")
	for _, limit := range []int{1, 4, 12} {
		run(fmt.Sprintf("limit=%d", limit), limit, "", nil)
	}

	fmt.Println("② 第 3 个地址出错")
	run("limit=2", 2, "?fail", nil)

	fmt.Println("③ 120 毫秒后叫停")
	stop := make(chan struct{})
	time.AfterFunc(120*time.Millisecond, func() { close(stop) })
	run("limit=2", 2, "", stop)

	fmt.Println("④ 三个工具的进度合成一路")
	merged := fetcher.Merge(nil,
		emit("搜索", 20*time.Millisecond, 3),
		emit("查数据库", 50*time.Millisecond, 2),
		emit("算汇总", 75*time.Millisecond, 1),
	)
	for event := range merged {
		fmt.Printf("  %s：%s\n", event.Source, event.Text)
	}
	fmt.Println("  全部结束")
}
