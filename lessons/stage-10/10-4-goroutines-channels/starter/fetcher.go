// Package fetcher 同时抓取多个地址，并把几路事件合成一路。
package fetcher

import "errors"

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

// FetchAll 同时最多抓 limit 个地址，结果的顺序和 urls 一致。
// 有一个失败，或者 stop 被关闭，就不再抓新的，等已经开始的都结束后返回错误。
// 不需要叫停时，stop 传 nil。
func FetchAll(urls []string, limit int, fetch Fetch, stop <-chan struct{}) ([]Page, error) {
	// TODO 第 1～3 步
	return nil, nil
}

// Merge 把几路事件合成一路。所有来源都关闭后，返回的 channel 也关闭。
// 接收方不想再收时关闭 stop，Merge 启动的 goroutine 会全部退出。
func Merge(stop <-chan struct{}, sources ...<-chan Event) <-chan Event {
	// TODO 第 4 步
	out := make(chan Event)
	close(out)
	return out
}
