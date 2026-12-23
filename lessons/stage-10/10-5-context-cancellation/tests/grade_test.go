package fetcher

import (
	"context"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"sync/atomic"
	"testing"
	"time"

	"mll.local/lessonkit"
)

// gradeLimit 是「马上返回」的上限。正常只要几毫秒，留足余量给很忙的电脑。
const gradeLimit = 2 * time.Second

// gradeServer 起一个本机服务，用例结束时先放行还在等的处理函数，再断开全部连接。
func gradeServer(t *testing.T, handle func(w http.ResponseWriter, r *http.Request, release <-chan struct{})) string {
	t.Helper()
	release := make(chan struct{})
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { handle(w, r, release) }))
	t.Cleanup(func() {
		close(release)
		server.CloseClientConnections()
		server.Close()
	})
	return server.URL
}

// gradeWait 等 ctx 取消后返回它的错误，相当于一个听话的、很慢的 fetch。
func gradeWait(ctx context.Context, _ string) (string, error) {
	<-ctx.Done()
	return "", ctx.Err()
}

func TestGetReadsBody(t *testing.T) {
	url := gradeServer(t, func(w http.ResponseWriter, r *http.Request, _ <-chan struct{}) {
		if r.URL.Path != "/policy" {
			w.WriteHeader(http.StatusNotFound)
			fmt.Fprint(w, "没有这个页面")
			return
		}
		fmt.Fprint(w, "差旅制度：高铁二等座")
	})
	var body, missing string
	var err, missingErr error
	lessonkit.Within(t, gradeLimit, "Get 没有返回", func() {
		body, err = Get(context.Background(), url+"/policy")
		missing, missingErr = Get(context.Background(), url+"/none")
	})
	lessonkit.NoError(t, "抓取正常的地址不应当出错", err)
	lessonkit.Equal(t, "Get 返回的正文不对", "差旅制度：高铁二等座", body)
	if missingErr == nil {
		lessonkit.Fail(t, "服务端返回 404，Get 却当成了成功", "返回错误", fmt.Sprintf("没有返回错误，正文是 %q", missing))
	}
	gradeBodyClosed(t)
}

// gradeBodyClosed 检查状态码不对时有没有关掉响应体。正文比连接两头的缓冲区大得多，
// 客户端不读也不关，服务端就一直写不完。
func gradeBodyClosed(t *testing.T) {
	left := make(chan struct{})
	url := gradeServer(t, func(w http.ResponseWriter, _ *http.Request, _ <-chan struct{}) {
		defer close(left)
		w.WriteHeader(http.StatusNotFound)
		_, _ = w.Write(make([]byte, 16<<20))
	})
	lessonkit.Within(t, gradeLimit, "服务端返回 404 和很长的正文，Get 没有返回", func() { _, _ = Get(context.Background(), url) })
	select {
	case <-left:
	case <-time.After(gradeLimit):
		lessonkit.Fail(t, "状态码不是 200，Get 返回之后这条连接还占着", "拿到响应之后就 defer resp.Body.Close()，不管从哪里返回都会执行",
			fmt.Sprintf("等了 %v，连接还没有释放", gradeLimit))
	}
}

func TestGetCancelled(t *testing.T) {
	for _, scene := range []struct {
		name string
		part string
	}{
		{"还没有响应时取消", ""},
		{"正文传到一半时取消", "前半段"},
	} {
		arrived := make(chan struct{})
		left := make(chan struct{})
		url := gradeServer(t, func(w http.ResponseWriter, r *http.Request, release <-chan struct{}) {
			if scene.part != "" {
				fmt.Fprint(w, scene.part)
				_ = http.NewResponseController(w).Flush()
			}
			close(arrived)
			select {
			case <-r.Context().Done():
				close(left)
			case <-release:
			}
		})
		ctx, cancel := context.WithCancel(context.Background())
		defer cancel()
		go func() {
			<-arrived
			time.Sleep(20 * time.Millisecond) // 让 Get 走到等正文的那一步
			cancel()
		}()
		var err error
		lessonkit.Within(t, gradeLimit, scene.name+"，Get 一直没有返回。检查请求有没有带上 ctx：http.NewRequestWithContext(ctx, …)", func() { _, err = Get(ctx, url) })
		lessonkit.ErrorIs(t, scene.name+"，Get 应当返回取消的错误", err, context.Canceled)
		select {
		case <-left:
		case <-time.After(gradeLimit):
			lessonkit.Fail(t, scene.name+"，服务端还在处理这个请求", "请求跟着 ctx 一起取消，服务端看到连接断开", "Get 返回了，请求还开着")
		}
	}
}

func TestLimitEachTooSlow(t *testing.T) {
	var body string
	var err error
	var stopped atomic.Bool
	slow := func(ctx context.Context, url string) (string, error) {
		defer stopped.Store(true)
		return gradeWait(ctx, url)
	}
	lessonkit.Within(t, gradeLimit, "限时 20 毫秒，LimitEach 却一直没有返回", func() {
		_, err = LimitEach(slow, 20*time.Millisecond)(context.Background(), "/slow")
	})
	lessonkit.ErrorIs(t, "单个地址超过限时，应当能认出 ErrTooSlow", err, ErrTooSlow)
	lessonkit.Eventually(t, gradeLimit, "LimitEach 返回了，那次抓取却没有停下", "fetch 收到的 ctx 到点取消", func() (bool, any) {
		return stopped.Load(), "fetch 还在等它的 ctx 取消"
	})

	broken := errors.New("连接被重置")
	lessonkit.Within(t, gradeLimit, "fetch 马上返回了，LimitEach 却没有返回", func() {
		body, err = LimitEach(func(_ context.Context, url string) (string, error) { return "内容 " + url, nil }, time.Minute)(context.Background(), "/a")
	})
	lessonkit.NoError(t, "没有超时，也没有出错，LimitEach 应当返回正文", err)
	lessonkit.Equal(t, "LimitEach 应当原样返回 fetch 的正文", "内容 /a", body)
	lessonkit.Within(t, gradeLimit, "fetch 马上返回了错误，LimitEach 却没有返回", func() {
		_, err = LimitEach(func(context.Context, string) (string, error) { return "", broken }, time.Minute)(context.Background(), "/a")
	})
	lessonkit.ErrorIs(t, "fetch 自己出错时，LimitEach 应当返回那个错误", err, broken)
	if errors.Is(err, ErrTooSlow) {
		lessonkit.Fail(t, "fetch 是自己出错的，没有超时", "不是 ErrTooSlow", err)
	}
}

func TestLimitEachParent(t *testing.T) {
	var err error
	cancelled, cancel := context.WithCancel(context.Background())
	defer cancel()
	time.AfterFunc(20*time.Millisecond, cancel)
	lessonkit.Within(t, gradeLimit, "外层的 ctx 取消了，LimitEach 却没有返回", func() {
		_, err = LimitEach(gradeWait, time.Minute)(cancelled, "/a")
	})
	lessonkit.ErrorIs(t, "外层取消了，LimitEach 应当返回外层的原因", err, context.Canceled)

	expired, cancelExpired := context.WithTimeout(context.Background(), 20*time.Millisecond)
	defer cancelExpired()
	lessonkit.Within(t, gradeLimit, "外层的 ctx 到期了，LimitEach 却没有返回", func() {
		_, err = LimitEach(gradeWait, time.Minute)(expired, "/a")
	})
	if errors.Is(err, ErrTooSlow) {
		lessonkit.Fail(t, "整批只有 20 毫秒，单个地址限时 1 分钟，先到期的是整批", "context.DeadlineExceeded，不是 ErrTooSlow", err)
	}
	lessonkit.ErrorIs(t, "外层先到期，LimitEach 应当返回外层的原因", err, context.DeadlineExceeded)
}

func TestFetchAllOrder(t *testing.T) {
	const limit, total = 3, 12
	urls := make([]string, total)
	want := make([]Page, total)
	for i := range urls {
		urls[i] = fmt.Sprintf("/%d", i)
		want[i] = Page{URL: urls[i], Body: "内容 " + urls[i]}
	}
	var running, highest atomic.Int64
	full := make(chan struct{})
	fetch := func(ctx context.Context, url string) (string, error) {
		n := running.Add(1)
		defer running.Add(-1)
		for old := highest.Load(); n > old && !highest.CompareAndSwap(old, n); old = highest.Load() {
		}
		if n == limit {
			select {
			case <-full:
			default:
				close(full)
			}
		}
		// 前几个等到同时有 limit 个在进行才放行；先开始的后结束，顺序就会打乱
		select {
		case <-full:
		case <-time.After(gradeLimit):
			return "", errors.New("等不到其他抓取同时进行")
		}
		if url == "/0" {
			time.Sleep(20 * time.Millisecond)
		}
		return "内容 " + url, nil
	}
	var pages []Page
	var err error
	lessonkit.Within(t, 2*gradeLimit, "FetchAll 没有返回", func() { pages, err = FetchAll(context.Background(), urls, limit, fetch) })
	if n := highest.Load(); 0 < n && n < limit {
		lessonkit.Fail(t, fmt.Sprintf("limit 是 %d，抓取却没有同时进行", limit), fmt.Sprintf("同时进行 %d 个", limit), fmt.Sprintf("最多同时 %d 个", highest.Load()))
	}
	lessonkit.NoError(t, "全部抓取都成功，FetchAll 不应当出错", err)
	if highest.Load() > limit {
		lessonkit.Fail(t, "同时进行的抓取超过了上限", fmt.Sprintf("最多 %d 个", limit), fmt.Sprintf("%d 个", highest.Load()))
	}
	lessonkit.Equal(t, "结果应当和 urls 一一对应、顺序一致", want, pages)
}

func TestFetchAllFirstError(t *testing.T) {
	broken := errors.New("连接被重置")
	var waiting, told atomic.Int64
	fetch := func(ctx context.Context, url string) (string, error) {
		if url != "/bad" {
			waiting.Add(1)
			<-ctx.Done()
			told.Add(1)
			return "", ctx.Err()
		}
		for waiting.Load() < 2 { // 等另外两个都开始了再失败
			select {
			case <-ctx.Done():
				return "", ctx.Err()
			case <-time.After(time.Millisecond):
			}
		}
		return "", broken
	}
	// 外层留一条退路：没有取消其余抓取时，用例也能结束
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	var err error
	lessonkit.Within(t, gradeLimit, "/bad 已经失败，另外两个抓取还在等，没有人告诉它们停下", func() {
		_, err = FetchAll(ctx, []string{"/a", "/b", "/bad", "/c", "/d"}, 3, fetch)
	})
	lessonkit.ErrorIs(t, "应当返回 /bad 的失败，其余抓取是被它连累才取消的", err, broken)
	lessonkit.Equal(t, "FetchAll 返回时，被取消的两个抓取应当都已经结束", waiting.Load(), told.Load())
}

func TestFetchAllCancelled(t *testing.T) {
	var started, finished atomic.Int64
	fetch := func(ctx context.Context, _ string) (string, error) {
		started.Add(1)
		<-ctx.Done()
		time.Sleep(20 * time.Millisecond) // 收尾要花一点时间
		finished.Add(1)
		return "", ctx.Err()
	}
	urls := []string{"/a", "/b", "/c", "/d", "/e", "/f", "/g", "/h"}
	var err error

	expired, cancelExpired := context.WithTimeout(context.Background(), 30*time.Millisecond)
	defer cancelExpired()
	lessonkit.Within(t, gradeLimit, "ctx 到期了，FetchAll 却没有返回", func() { _, err = FetchAll(expired, urls, 2, fetch) })
	ended := finished.Load()
	lessonkit.ErrorIs(t, "ctx 到期后，FetchAll 应当返回到期的原因", err, context.DeadlineExceeded)
	if n := started.Load(); n > 2 {
		lessonkit.Fail(t, "ctx 到期后又抓了新的地址", "只有到期之前开始的，最多 2 个", fmt.Sprintf("开始了 %d 个", n))
	}
	lessonkit.Equal(t, "FetchAll 返回时，已经开始的抓取还没有全部结束", started.Load(), ended)

	started.Store(0)
	cancelled, cancel := context.WithCancel(context.Background())
	cancel()
	lessonkit.Within(t, gradeLimit, "传入的 ctx 早就取消了，FetchAll 却没有返回", func() { _, err = FetchAll(cancelled, urls, 2, fetch) })
	lessonkit.ErrorIs(t, "传入的 ctx 早就取消了，FetchAll 应当返回取消的原因", err, context.Canceled)
	lessonkit.Equal(t, "传入的 ctx 早就取消了，一个地址都不应当抓", int64(0), started.Load())
}

func TestContextsReleased(t *testing.T) {
	lessonkit.NoLeaks(t)
	var got context.Context
	fetch := func(ctx context.Context, url string) (string, error) {
		got = ctx
		return "内容 " + url, nil
	}
	var err error
	lessonkit.Within(t, gradeLimit, "LimitEach 没有返回", func() {
		_, err = LimitEach(fetch, time.Hour)(context.Background(), "/a")
	})
	lessonkit.NoError(t, "LimitEach 不应当出错", err)
	if got.Err() == nil {
		lessonkit.Fail(t, "LimitEach 返回了，它派生的 ctx 还没有取消，计时器要一小时后才释放", "返回之前调用 cancel", "fetch 收到的 ctx 仍然有效")
	}
	lessonkit.Within(t, gradeLimit, "FetchAll 没有返回", func() {
		_, err = FetchAll(context.Background(), []string{"/a"}, 1, fetch)
	})
	lessonkit.NoError(t, "FetchAll 不应当出错", err)
	if got.Err() == nil {
		lessonkit.Fail(t, "FetchAll 全部成功并返回了，它派生的 ctx 还没有取消", "返回之前调用 cancel", "fetch 收到的 ctx 仍然有效")
	}
}

func TestRecordAfterCancel(t *testing.T) {
	type seen struct {
		calls   int
		err     error
		limited bool
		id      string
		record  Record
	}
	var last seen
	var saveErr error
	save := func(ctx context.Context, record Record) error {
		_, limited := ctx.Deadline()
		last = seen{calls: last.calls + 1, err: ctx.Err(), limited: limited, id: RequestID(ctx), record: record}
		return saveErr
	}
	var err error
	run := func(ctx context.Context, fetch Fetch) {
		last = seen{}
		lessonkit.Within(t, gradeLimit, "FetchAndRecord 没有返回", func() {
			_, err = FetchAndRecord(WithRequestID(ctx, "req-7"), []string{"/a", "/b"}, 2, fetch, save)
		})
		lessonkit.Equal(t, "每一批应当正好保存一条记录", 1, last.calls)
	}

	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	time.AfterFunc(20*time.Millisecond, cancel)
	run(ctx, gradeWait)
	lessonkit.ErrorIs(t, "被取消后，FetchAndRecord 应当返回取消的原因", err, context.Canceled)
	if last.err != nil {
		lessonkit.Fail(t, "请求已经取消，保存记录用的还是那个 ctx，数据库会直接拒绝", "保存用的 ctx 没有取消", last.err)
	}
	lessonkit.Equal(t, "保存用的 ctx 应当带着原来的请求 ID", "req-7", last.id)
	if !last.limited {
		lessonkit.Fail(t, "保存用的 ctx 没有时限，数据库卡住时会一直等", "有自己的截止时间", "没有截止时间")
	}
	lessonkit.ErrorIs(t, "记录里应当写明这一批为什么没有完成", last.record.Err, context.Canceled)

	run(context.Background(), func(_ context.Context, url string) (string, error) { return url, nil })
	lessonkit.NoError(t, "全部成功时不应当出错", err)
	lessonkit.Equal(t, "全部成功时的记录不对", Record{Pages: 2}, last.record)

	saveErr = errors.New("数据库连不上")
	run(context.Background(), func(_ context.Context, url string) (string, error) { return url, nil })
	lessonkit.ErrorIs(t, "保存失败时，应当把保存的错误告诉调用方", err, saveErr)
}
