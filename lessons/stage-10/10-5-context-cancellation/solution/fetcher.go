// Package fetcher 同时抓取多个地址，随时可以叫停。
package fetcher

import (
	"context"
	"errors"
	"fmt"
	"io"
	"net/http"
	"sync"
	"time"
)

// region types
// Fetch 抓取一个地址，返回正文。ctx 取消后它应当尽快返回错误。
type Fetch func(ctx context.Context, url string) (string, error)

// Page 是一个地址抓到的内容。
type Page struct {
	URL  string
	Body string
}

// Record 是一批抓取的结果记录。
type Record struct {
	Pages int
	Err   error
}

// Save 把记录写到别处，比如数据库。
type Save func(ctx context.Context, record Record) error

// ErrTooSlow 表示单个地址超过了它自己的限时。
var ErrTooSlow = errors.New("这个地址太慢")

// saveTimeout 是保存一条记录最多用多久。
const saveTimeout = 2 * time.Second

// endregion types

// region request-id
type requestIDKey struct{}

// WithRequestID 返回带着请求 ID 的 ctx。
func WithRequestID(ctx context.Context, id string) context.Context {
	return context.WithValue(ctx, requestIDKey{}, id)
}

// RequestID 取出请求 ID，没有时返回空字符串。
func RequestID(ctx context.Context) string {
	id, _ := ctx.Value(requestIDKey{}).(string)
	return id
}

// endregion request-id

// region get
// Get 用 HTTP 抓取一个地址。状态码不是 200 时返回错误。
func Get(ctx context.Context, url string) (string, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return "", err
	}
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		return "", err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return "", fmt.Errorf("状态码是 %d", resp.StatusCode)
	}
	body, err := io.ReadAll(resp.Body)
	if err != nil {
		return "", fmt.Errorf("读取正文：%w", err)
	}
	return string(body), nil
}

// endregion get

// region limit-each
// LimitEach 给 fetch 的每次调用加上限时。到点返回 ErrTooSlow；
// 外层的 ctx 先取消或先到期时，返回外层的原因。
func LimitEach(fetch Fetch, limit time.Duration) Fetch {
	return func(ctx context.Context, url string) (string, error) {
		ctx, cancel := context.WithTimeoutCause(ctx, limit, ErrTooSlow)
		defer cancel()

		body, err := fetch(ctx, url)
		if err != nil && context.Cause(ctx) == ErrTooSlow {
			return "", fmt.Errorf("%w，超过了 %v", ErrTooSlow, limit)
		}
		return body, err
	}
}

// endregion limit-each

// region fetch-all
// FetchAll 同时最多抓 limit 个地址，结果的顺序和 urls 一致。
// 有一个失败，或者 ctx 取消，就取消正在进行的抓取，等它们都结束后返回最初的原因。
func FetchAll(ctx context.Context, urls []string, limit int, fetch Fetch) ([]Page, error) {
	if limit < 1 {
		return nil, fmt.Errorf("limit 是 %d，至少要 1", limit)
	}
	ctx, cancel := context.WithCancelCause(ctx)
	defer cancel(nil)
	jobs := make(chan int, len(urls)) // 装得下全部下标，下面的发送不会阻塞
	for i := range urls {
		jobs <- i
	}
	close(jobs)
	pages := make([]Page, len(urls))
	var wg sync.WaitGroup
	for range min(limit, len(urls)) {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := range jobs {
				if ctx.Err() != nil {
					return
				}
				body, err := fetch(ctx, urls[i])
				if err != nil {
					cancel(fmt.Errorf("抓取 %s：%w", urls[i], err))
					return
				}
				pages[i] = Page{URL: urls[i], Body: body}
			}
		}()
	}
	wg.Wait()

	if err := context.Cause(ctx); err != nil {
		return nil, err
	}
	return pages, nil
}

// endregion fetch-all

// region record
// FetchAndRecord 抓取一批地址，不管成功、失败还是被取消，都用 save 留下一条记录。
func FetchAndRecord(ctx context.Context, urls []string, limit int, fetch Fetch, save Save) ([]Page, error) {
	pages, err := FetchAll(ctx, urls, limit, fetch)

	saveCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), saveTimeout)
	defer cancel()
	if saveErr := save(saveCtx, Record{Pages: len(pages), Err: err}); saveErr != nil {
		return pages, errors.Join(err, fmt.Errorf("保存记录：%w", saveErr))
	}
	return pages, err
}

// endregion record
