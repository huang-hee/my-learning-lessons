// Package fetcher 同时抓取多个地址，并把几路事件合成一路。
package fetcher

import (
	"errors"
	"fmt"
	"sync"
)

// region types
// Fetch 抓取一个地址，返回内容。它会在多个 goroutine 里同时被调用。
type Fetch func(url string) (string, error)

// Page 是一个地址抓到的内容。
type Page struct {
	URL  string
	Body string
}

// ErrStopped 表示还没抓完就被叫停了。
var ErrStopped = errors.New("抓取被叫停")

// Event 是一路事件里的一条，Source 说明它来自哪里。
type Event struct {
	Source string
	Text   string
}

// endregion types

// region fetch-all
// FetchAll 同时最多抓 limit 个地址，结果的顺序和 urls 一致。
// 第 2 步：固定数量的 worker。有失败也会全部抓完，stop 还没用上。
func FetchAll(urls []string, limit int, fetch Fetch, stop <-chan struct{}) ([]Page, error) {
	if limit < 1 {
		return nil, fmt.Errorf("limit 是 %d，至少要 1", limit)
	}

	jobs := make(chan int, len(urls)) // 装得下全部下标，下面的发送不会阻塞
	for i := range urls {
		jobs <- i
	}
	close(jobs)

	pages := make([]Page, len(urls))
	errs := make([]error, len(urls))
	var wg sync.WaitGroup
	for range min(limit, len(urls)) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range jobs {
				body, err := fetch(urls[i])
				if err != nil {
					errs[i] = fmt.Errorf("抓取 %s：%w", urls[i], err)
					continue
				}
				pages[i] = Page{URL: urls[i], Body: body}
			}
		}()
	}
	wg.Wait()

	if err := errors.Join(errs...); err != nil {
		return nil, err
	}
	return pages, nil
}

// endregion fetch-all

// Merge 把几路事件合成一路。所有来源都关闭后，返回的 channel 也关闭。
// 接收方不想再收时关闭 stop，Merge 启动的 goroutine 会全部退出。
func Merge(stop <-chan struct{}, sources ...<-chan Event) <-chan Event {
	// TODO 第 4 步
	out := make(chan Event)
	close(out)
	return out
}
