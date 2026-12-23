package chatapi

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"mime"
	"net"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"mll.local/lessonkit"
)

// gradeLimit 是「马上」的上限。正常只要几毫秒，留足余量给很忙的电脑。
const gradeLimit = 2 * time.Second

const gradeQuestion = `{"messages":[{"role":"user","content":"报销"}]}`

// gradeLog 收集日志，可以被多个 goroutine 同时写。
type gradeLog struct {
	mu  sync.Mutex
	buf bytes.Buffer
}

func (l *gradeLog) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.Write(p)
}

func (l *gradeLog) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.buf.String()
}

// gradeModel 是由用例控制的模型：用例往 pieces 里放一片，它就给出一片；ctx 取消后关闭 channel。
type gradeModel struct {
	started   chan struct{} // 处理函数调用 Stream 时放一个
	pieces    chan Piece
	cancelled chan struct{}
	once      sync.Once
	done      bool // 用例已经让模型说完
}

// finish 让模型说完。只在用例所在的 goroutine 里调用。
func (m *gradeModel) finish() {
	if !m.done {
		m.done = true
		close(m.pieces)
	}
}

func newGradeModel() *gradeModel {
	return &gradeModel{started: make(chan struct{}, 8), pieces: make(chan Piece), cancelled: make(chan struct{})}
}

func (m *gradeModel) Stream(ctx context.Context, _ []Message) <-chan Piece {
	m.started <- struct{}{}
	out := make(chan Piece)
	go func() {
		defer close(out)
		for {
			select {
			case piece, ok := <-m.pieces:
				if !ok {
					return
				}
				select {
				case out <- piece:
				case <-ctx.Done():
				}
			case <-ctx.Done():
				m.once.Do(func() { close(m.cancelled) })
				return
			}
		}
	}()
	return out
}

func gradeConfig(model Model, log io.Writer) Config {
	return Config{
		Model:         model,
		Logger:        slog.New(slog.NewTextHandler(log, &slog.HandlerOptions{Level: slog.LevelDebug})),
		MaxBody:       2000,
		Heartbeat:     time.Minute,
		HeaderTimeout: time.Minute,
		ReadTimeout:   time.Minute,
		EventTimeout:  time.Minute,
	}
}

// gradeServe 在本机端口上运行一个 http.Server，返回地址。用例结束时断开全部连接。
func gradeServe(t *testing.T, server *http.Server) string {
	t.Helper()
	server.ErrorLog = slog.NewLogLogger(slog.NewTextHandler(io.Discard, nil), slog.LevelError)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	go func() { _ = server.Serve(ln) }()
	t.Cleanup(func() { _ = server.Close() })
	return "http://" + ln.Addr().String()
}

// gradeStream 是一条正在接收的响应。
type gradeStream struct {
	model  *gradeModel
	resp   *http.Response
	frames chan gradeFrame
	fed    chan struct{} // 第 1 片已经交给模型
	leave  context.CancelFunc
}

// gradeFrame 是流里的一段：一个事件、一行注释，或者流的结尾。
type gradeFrame struct {
	event   string
	data    string
	comment bool
	end     bool
	err     error
}

func (f gradeFrame) String() string {
	switch {
	case f.end && f.err == nil:
		return "流正常结束了"
	case f.end:
		return "连接断开了：" + f.err.Error()
	case f.comment:
		return "注释行 :" + f.data
	}
	return fmt.Sprintf("event: %s，data: %s", f.event, f.data)
}

// gradeOpen 让模型给出第 1 片，再发一次对话请求，等到客户端收到这一片。
func gradeOpen(t *testing.T, base string, model *gradeModel, first string) *gradeStream {
	t.Helper()
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, base+"/api/chat", strings.NewReader(gradeQuestion))
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("Content-Type", "application/json")
	s := &gradeStream{model: model, frames: make(chan gradeFrame, 256), fed: make(chan struct{}), leave: cancel}
	go func() {
		defer close(s.fed)
		select {
		case model.pieces <- Piece{Text: first}:
		case <-ctx.Done():
		}
	}()
	failed := make(chan error, 1)
	arrived := make(chan struct{})
	go func() {
		var err error
		if s.resp, err = gradeClient(t).Do(req); err != nil {
			failed <- err
			return
		}
		close(arrived)
		gradeParse(s.resp.Body, s.frames)
	}()

	const expected = "马上收到状态码 200 和第 1 个 delta 事件"
	select {
	case <-arrived:
	case err := <-failed:
		lessonkit.NoError(t, "请求 /api/chat 时连接断了", err)
	case <-time.After(gradeLimit):
		s.blame(t, "模型已经给出第 1 片，客户端什么都没有收到，连响应头也没有", expected, arrived)
	}
	if s.resp.StatusCode != http.StatusOK {
		lessonkit.Fail(t, "模型正常给出了第 1 片，状态码不对", http.StatusOK, s.resp.StatusCode)
	}
	s.delta(t, "模型已经给出第 1 片", first)
	return s
}

// blame 在客户端等不到内容时找原因：让模型说完，看内容是最后一起到，还是根本没有写。
func (s *gradeStream) blame(t *testing.T, note, expected string, arrived <-chan struct{}) {
	t.Helper()
	if s.model.done {
		lessonkit.Fail(t, note, expected, fmt.Sprintf("等了 %v，什么都没有收到", gradeLimit))
	}
	select {
	case <-s.fed:
	default:
		lessonkit.Fail(t, note, expected, "处理函数没有调用 Model.Stream，或者没有从它返回的 channel 里取内容")
	}
	s.model.finish()
	select {
	case <-arrived: // nil 表示响应头早就到了
	case frame := <-s.frames:
		if frame.end {
			lessonkit.Fail(t, note, expected, "模型说完之后响应就结束了，这一片一直没有写给客户端。"+gradeUnwrapHint(t, "检查每一片有没有写进响应"))
		}
	case <-time.After(gradeLimit):
		lessonkit.Fail(t, note, expected, "模型说完了也没有收到。"+gradeUnwrapHint(t, "处理函数没有往响应里写内容，或者一直没有返回"))
	}
	if arrived == nil {
		lessonkit.Fail(t, note, expected, "模型说完之后才收到。"+gradeLateHint(t))
	}
	lessonkit.Fail(t, note, expected, "模型说完、处理函数返回之后才一起收到。"+gradeLateHint(t))
}

// gradeLateHint 说明内容为什么晚到：中间件换掉的 w 不支持 Flush、收齐了才写，或者写了没有 Flush。
func gradeLateHint(t *testing.T) string {
	other := "内容已经写了，还留在缓冲区里。检查是不是每次写完都调用了 http.NewResponseController(w).Flush()。w.(http.Flusher) 这种断言在 w 被中间件包过之后会失败"
	if !gradeProbeWrite(t) {
		other = "模型给出一片之后，处理函数没有马上把它写进响应，而是收齐了再写，这时 Flush 也来不及了。在收取模型内容的循环里，每等到一片就写一个事件并 Flush"
	}
	return gradeUnwrapHint(t, other)
}

// gradeWriter 是记下内容的 ResponseWriter，Flush 和设期限都直接成功。
type gradeWriter struct {
	gradeLog
	header http.Header
}

func (w *gradeWriter) Header() http.Header              { return w.header }
func (w *gradeWriter) WriteHeader(int)                  {}
func (w *gradeWriter) Flush()                           {}
func (w *gradeWriter) SetWriteDeadline(time.Time) error { return nil }
func (w *gradeWriter) SetReadDeadline(time.Time) error  { return nil }

// gradeProbeWrite 只给模型一片，不让它说完，看处理函数会不会马上写进响应。
func gradeProbeWrite(t *testing.T) bool {
	model, w := newGradeModel(), &gradeWriter{header: http.Header{}}
	ctx, cancel := context.WithCancel(context.Background())
	handler, done := NewServer(gradeConfig(model, io.Discard)).Handler, make(chan struct{})
	go func() {
		defer close(done)
		handler.ServeHTTP(w, httptest.NewRequest(http.MethodPost, "/api/chat", strings.NewReader(gradeQuestion)).WithContext(ctx))
	}()
	defer func() {
		cancel()
		select {
		case <-done:
		case <-time.After(gradeLimit):
		}
	}()
	select {
	case model.pieces <- Piece{Text: "probe"}:
	case <-time.After(gradeLimit):
		return false
	}
	for begin := time.Now(); time.Since(begin) < gradeLimit/2; time.Sleep(5 * time.Millisecond) {
		if strings.Contains(w.String(), "probe") {
			return true
		}
	}
	return false
}

// gradeUnwrapHint 在中间件换掉的 w 不能 Flush 时说明这个原因，能 Flush 时返回 other。
func gradeUnwrapHint(t *testing.T, other string) string {
	if err := gradeProbeFlush(t); err != nil {
		return "原因在中间件：它把 w 换成了自己的结构体，Flush 和 SetWriteDeadline 都返回「" + err.Error() + "」。给这个结构体加上 Unwrap() http.ResponseWriter 方法"
	}
	return other
}

// gradeProbeFlush 在学习者的两层中间件里面 Flush 一次，返回得到的错误。
func gradeProbeFlush(t *testing.T) error {
	result := make(chan error, 1)
	probe := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		result <- http.NewResponseController(w).Flush()
	})
	base := gradeServe(t, &http.Server{Handler: withRequestID(logAndRecover(gradeConfig(nil, io.Discard).Logger, probe))})
	resp, err := gradeClient(t).Get(base)
	if err != nil {
		return nil
	}
	resp.Body.Close()
	select {
	case err := <-result:
		return err
	default: // 中间件没有调用 next
		return nil
	}
}

// cut 说明一条流为什么在模型说完之前就结束了。
func (s *gradeStream) cut(t *testing.T, frame gradeFrame) string {
	how := "响应就结束了"
	if frame.err != nil {
		how = "连接就断了（" + frame.err.Error() + "）"
	}
	return "模型还没说完，" + how + "，处理函数提前返回了。" + gradeUnwrapHint(t, "看看写事件或者 Flush 返回了什么错误")
}

func gradeClient(t *testing.T) *http.Client {
	transport := &http.Transport{}
	t.Cleanup(transport.CloseIdleConnections)
	return &http.Client{Transport: transport}
}

// gradeParse 按 SSE 的规则把响应体切成一段一段：空行结束一个事件，冒号开头是注释。
func gradeParse(body io.ReadCloser, frames chan<- gradeFrame) {
	defer body.Close()
	reader := bufio.NewReader(body)
	var event string
	var data []string
	for {
		line, err := reader.ReadString('\n')
		if err != nil {
			if err == io.EOF {
				err = nil
			}
			frames <- gradeFrame{end: true, err: err}
			return
		}
		line = strings.TrimRight(line, "\r\n")
		name, value, _ := strings.Cut(line, ":")
		value = strings.TrimPrefix(value, " ")
		switch {
		case line == "":
			if data != nil {
				frames <- gradeFrame{event: event, data: strings.Join(data, "\n")}
			}
			event, data = "", nil
		case name == "":
			frames <- gradeFrame{comment: true, data: value}
		case name == "event":
			event = value
		case name == "data":
			data = append(data, value)
		}
	}
}

// next 取下一个事件，跳过注释。
func (s *gradeStream) next(t *testing.T, note, expected string) gradeFrame {
	t.Helper()
	timer := time.NewTimer(gradeLimit)
	defer timer.Stop()
	for {
		select {
		case frame := <-s.frames:
			if frame.end && !s.model.done {
				lessonkit.Fail(t, note, expected, s.cut(t, frame))
			}
			if !frame.comment {
				return frame
			}
		case <-timer.C:
			s.blame(t, note+"，客户端没有收到", expected, nil)
		}
	}
}

func (s *gradeStream) delta(t *testing.T, note, want string) {
	t.Helper()
	expected := fmt.Sprintf("一个 delta 事件，data 是 %s", gradeJSON(map[string]string{"text": want}))
	frame := s.next(t, note, expected)
	var body struct {
		Text *string `json:"text"`
	}
	if frame.event != "delta" || json.Unmarshal([]byte(frame.data), &body) != nil || body.Text == nil || *body.Text != want {
		lessonkit.Fail(t, note, expected, frame.String())
	}
}

func (s *gradeStream) finish(t *testing.T, after string) {
	t.Helper()
	if frame := s.next(t, after+"之后，响应没有结束", "流正常结束"); !frame.end || frame.err != nil {
		lessonkit.Fail(t, after+"之后不应当再有内容，也不应当把连接弄断", "流正常结束", frame.String())
	}
}

func gradeJSON(value any) string {
	text, _ := json.Marshal(value)
	return string(text)
}

func gradeGive(t *testing.T, s *gradeStream, piece Piece) {
	t.Helper()
	const note, expected = "模型给出了一片，处理函数没有来取", "处理函数一直在等模型的下一片"
	select {
	case s.model.pieces <- piece:
	case frame := <-s.frames:
		for frame.comment { // 心跳不影响
			select {
			case s.model.pieces <- piece:
				return
			case frame = <-s.frames:
			case <-time.After(gradeLimit):
				lessonkit.Fail(t, note, expected, fmt.Sprintf("等了 %v 也没有取走", gradeLimit))
			}
		}
		if frame.end {
			lessonkit.Fail(t, note, expected, s.cut(t, frame))
		}
		lessonkit.Fail(t, "模型还没有给出下一片，客户端却多收到一个事件", "等模型给出下一片", frame.String())
	case <-time.After(gradeLimit):
		lessonkit.Fail(t, note, expected, fmt.Sprintf("等了 %v 也没有取走", gradeLimit))
	}
}

// gradeErrorCode 检查响应是 { "error": { "code", "message" } }，返回 code。
func gradeErrorCode(t *testing.T, note, body string) string {
	t.Helper()
	var parsed errorBody
	if err := json.Unmarshal([]byte(body), &parsed); err != nil || parsed.Error.Code == "" || parsed.Error.Message == "" {
		lessonkit.Fail(t, note+"，错误响应的格式不对", `{"error":{"code":"…","message":"…"}}`, body)
	}
	return parsed.Error.Code
}

// gradeNoRawError 检查响应里没有标准库的错误原文。
func gradeNoRawError(t *testing.T, note, body string) {
	t.Helper()
	for _, raw := range []string{
		"json:", "cannot unmarshal", "Go struct field", "Go value", "invalid character", "unexpected EOF",
		"chatapi.", "http:", "i/o timeout", "read tcp",
	} {
		if strings.Contains(body, raw) {
			lessonkit.Fail(t, note+"，响应里出现了「"+raw+"」：这是标准库的错误原文，会带出内部的结构体名、类型名或地址，换个 Go 版本文字还会变",
				"用自己的话说明错在哪一类，原文只写进日志", body)
		}
	}
}

func TestBadBody(t *testing.T) {
	model, log := newGradeModel(), &gradeLog{}
	handler := NewServer(gradeConfig(model, log)).Handler
	post := func(note, body string, chunked bool) *httptest.ResponseRecorder {
		w := httptest.NewRecorder()
		ctx, cancel := context.WithCancel(context.Background())
		cancel() // 合格的请求会走到模型那里，让它马上结束
		r := httptest.NewRequest(http.MethodPost, "/api/chat", strings.NewReader(body)).WithContext(ctx)
		if chunked {
			r.ContentLength = -1
		}
		lessonkit.Within(t, gradeLimit, note+"时，处理函数没有返回", func() { handler.ServeHTTP(w, r) })
		return w
	}
	want := func(status int, code, note, body string, chunked bool) {
		t.Helper()
		w := post(note, body, chunked)
		if w.Code != status {
			lessonkit.Fail(t, note+"，状态码不对", status, fmt.Sprintf("%d，响应体 %s", w.Code, strings.TrimSpace(w.Body.String())))
		}
		lessonkit.Equal(t, note+"，错误码不对", code, gradeErrorCode(t, note, w.Body.String()))
		gradeNoRawError(t, note, w.Body.String())
	}
	for _, bad := range [][2]string{
		{"请求体不是 JSON", `你好`},
		{"JSON 只有一半", `{"messages":[{"role":"user"`},
		{"请求体是空的", ``},
		{"messages 的类型不对", `{"messages":"报销"}`},
		{"messages 里是字符串", `{"messages":["报销"]}`},
		{"content 是数字", `{"messages":[{"role":"user","content":5}]}`},
		{"最外层是数组", `[]`},
		{"messages 写成了 message", `{"message":[{"role":"user","content":"报销"}]}`},
		{"多了一个不认识的字段", `{"messages":[{"role":"user","content":"报销"}],"temprature":1}`},
		{"messages 是空的", `{"messages":[]}`},
		{"role 写错了", `{"messages":[{"role":"usr","content":"报销"}]}`},
		{"content 是空的", `{"messages":[{"role":"user","content":""}]}`},
		{"JSON 后面还有一个 JSON", gradeQuestion + gradeQuestion},
		{"JSON 后面还有别的内容", gradeQuestion + "}"},
	} {
		want(http.StatusBadRequest, "invalid_request", bad[0], bad[1], false)
	}

	for _, raw := range [][2]string{{"messages 的类型不对", "cannot unmarshal"}, {"多了一个不认识的字段 temprature", "temprature"}} {
		if !strings.Contains(log.String(), raw[1]) {
			lessonkit.Fail(t, raw[0]+"，日志里没有解码器的错误原文，出了问题查不到原因", "Config.Logger 记一行，里面有「"+raw[1]+"」", fmt.Sprintf("日志是 %.300q", log.String()))
		}
	}

	long := `{"messages":[{"role":"user","content":"` + strings.Repeat("a", 3000) + `"}]}`
	want(http.StatusRequestEntityTooLarge, "payload_too_large", "请求体有 3000 多字节，MaxBody 是 2000", long, false)
	want(http.StatusRequestEntityTooLarge, "payload_too_large", "请求体超长，请求头里没有写长度", long, true)

	fits := `{"messages":[{"role":"user","content":"` + strings.Repeat("a", 1500) + `"}]}`
	if w := post("请求体合格", fits, false); w.Code == http.StatusBadRequest || w.Code == http.StatusRequestEntityTooLarge {
		lessonkit.Fail(t, "请求体合格，也没有超过 MaxBody，却被拒绝了", "不是 400，也不是 413", fmt.Sprintf("%d，响应体 %s", w.Code, strings.TrimSpace(w.Body.String())))
	}
}

func TestRequestID(t *testing.T) {
	log := &gradeLog{}
	var seen string
	inner := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) { seen = RequestID(r.Context()) })
	cfg := gradeConfig(newGradeModel(), log)
	call := func(handler http.Handler, given string) string {
		w := httptest.NewRecorder()
		r := httptest.NewRequest(http.MethodGet, "/healthz", nil)
		if given != "" {
			r.Header.Set("X-Request-ID", given)
		}
		handler.ServeHTTP(w, r)
		return w.Header().Get("X-Request-ID")
	}
	chain := withRequestID(logAndRecover(cfg.Logger, inner))

	lessonkit.Equal(t, "客户端带了 X-Request-ID: web-42，响应头里应当是同一个", "web-42", call(chain, "web-42"))
	lessonkit.Equal(t, "处理函数里 RequestID(r.Context()) 取到的 ID 不对", "web-42", seen)
	if !strings.Contains(log.String(), "web-42") {
		lessonkit.Fail(t, "日志里找不到这次请求的 ID，出了问题没法按 ID 查", "有一行日志带着 web-42", log.String())
	}

	first, second := call(chain, ""), call(chain, "")
	if first == "" {
		lessonkit.Fail(t, "客户端没有带 X-Request-ID，应当生成一个", "响应头里有新生成的 ID", "响应头里没有 X-Request-ID")
	}
	if first == second {
		lessonkit.Fail(t, "两次请求生成了同一个 ID，日志里就分不开了", "两个不同的 ID", fmt.Sprintf("两次都是 %q", first))
	}
	for _, bad := range []string{strings.Repeat("a", 5000), "a b\tstatus=200"} {
		if got := call(chain, bad); got == bad || got == "" {
			lessonkit.Fail(t, "客户端给的 ID 太长或带有空白字符，不能照抄进响应头和日志", "换成新生成的 ID", fmt.Sprintf("%.40q", got))
		}
	}
	if call(NewServer(cfg).Handler, "web-43") != "web-43" {
		lessonkit.Fail(t, "GET /healthz 的响应没有请求 ID", "NewServer 里的全部路由都经过 withRequestID", "响应头里的 X-Request-ID 不是 web-43")
	}
	if !strings.Contains(log.String(), "web-43") {
		lessonkit.Fail(t, "NewServer 套好中间件之后，日志里没有请求 ID", "withRequestID 包在 logAndRecover 外面，先有 ID 再记日志", log.String())
	}
}

func TestPanic(t *testing.T) {
	log := &gradeLog{}
	mux := http.NewServeMux()
	mux.HandleFunc("/before", func(http.ResponseWriter, *http.Request) { panic("数组越界了") })
	mux.HandleFunc("/after", func(w http.ResponseWriter, _ *http.Request) {
		fmt.Fprint(w, "前半段")
		_ = http.NewResponseController(w).Flush()
		panic("发到一半")
	})
	mux.HandleFunc("/ok", func(w http.ResponseWriter, _ *http.Request) {
		w.WriteHeader(http.StatusCreated)
		fmt.Fprint(w, "正常")
	})
	base := gradeServe(t, &http.Server{Handler: withRequestID(logAndRecover(gradeConfig(nil, log).Logger, mux))})
	client := gradeClient(t)
	get := func(path string) (status int, body string, err error) {
		lessonkit.Within(t, gradeLimit, "GET "+path+" 没有得到响应", func() {
			req, _ := http.NewRequest(http.MethodGet, base+path, nil)
			req.Header.Set("X-Request-ID", "crash"+strings.ReplaceAll(path, "/", "-"))
			var resp *http.Response
			if resp, err = client.Do(req); err != nil {
				return
			}
			defer resp.Body.Close()
			var raw []byte
			raw, err = io.ReadAll(resp.Body)
			status, body = resp.StatusCode, string(raw)
		})
		return status, body, err
	}

	status, body, err := get("/before")
	if err != nil {
		lessonkit.Fail(t, "处理函数一开始就 panic，客户端应当收到一个正常的错误响应", "500 和 JSON 错误", "没有响应，连接断了："+err.Error())
	}
	lessonkit.Equal(t, "处理函数 panic 之后的状态码不对", 500, status)
	lessonkit.Equal(t, "处理函数 panic 之后的错误码不对", "internal_error", gradeErrorCode(t, "处理函数 panic 之后", body))
	if strings.Contains(body, "数组越界了") {
		lessonkit.Fail(t, "panic 的内容不应当发给客户端", "只说服务内部出错", body)
	}
	if text := log.String(); !strings.Contains(text, "数组越界了") || !strings.Contains(text, "crash-before") {
		lessonkit.Fail(t, "日志里应当有 panic 的内容和请求 ID，否则没法排查", "日志里有「数组越界了」和 crash-before", text)
	}

	if status, body, err = get("/after"); err == nil {
		lessonkit.Fail(t, "已经发出一半才 panic，客户端却以为响应完整地收完了", "连接断开，客户端读响应体时出错", fmt.Sprintf("%d，响应体 %q，没有出错", status, body))
	}
	status, body, err = get("/ok")
	lessonkit.NoError(t, "有请求 panic 之后，后面的请求应当照常", err)
	lessonkit.Equal(t, "中间件不应当改动正常的响应", "201 正常", fmt.Sprintf("%d %s", status, body))
}

func TestStream(t *testing.T) {
	model := newGradeModel()
	base := gradeServe(t, NewServer(gradeConfig(model, io.Discard)))
	pieces := []string{"差旅报销：\n\n1. 提交申请", "\n2. 上传「发票」", "data: 不是新的一行\n"}
	s := gradeOpen(t, base, model, pieces[0])

	kind, _, _ := mime.ParseMediaType(s.resp.Header.Get("Content-Type"))
	lessonkit.Equal(t, "流式响应的 Content-Type 不对", "text/event-stream", kind)
	if !strings.Contains(s.resp.Header.Get("Cache-Control"), "no-cache") {
		lessonkit.Fail(t, "流式响应不能被缓存", "Cache-Control: no-cache", "Cache-Control: "+s.resp.Header.Get("Cache-Control"))
	}
	for i, want := range pieces[1:] {
		gradeGive(t, s, Piece{Text: want})
		s.delta(t, fmt.Sprintf("模型已经给出第 %d 片", i+2), want)
	}
	s.done(t)
	s.finish(t, "done ")
}

// done 让模型说完，等 done 事件。
func (s *gradeStream) done(t *testing.T) {
	t.Helper()
	s.model.finish()
	if frame := s.next(t, "模型说完了", "一个 done 事件"); frame.event != "done" {
		lessonkit.Fail(t, "模型说完了，最后一个事件应当是 done", "event: done，data: {}", frame.String())
	}
}

func TestModelError(t *testing.T) {
	const secret = "dial tcp 10.0.0.8:9000"
	log := &gradeLog{}
	broken := Piece{Err: errors.New(secret)}

	model := newGradeModel()
	base := gradeServe(t, NewServer(gradeConfig(model, log)))
	go func() { model.pieces <- broken }()
	var status int
	var body string
	lessonkit.Within(t, gradeLimit, "模型一开始就出错了，客户端没有收到响应", func() {
		resp, err := gradeClient(t).Post(base+"/api/chat", "application/json", strings.NewReader(gradeQuestion))
		lessonkit.NoError(t, "请求 /api/chat 时连接断了", err)
		defer resp.Body.Close()
		raw, _ := io.ReadAll(resp.Body)
		status, body = resp.StatusCode, string(raw)
	})
	lessonkit.Equal(t, "一片内容都还没有发出，模型就出错了，状态码不对", http.StatusInternalServerError, status)
	gradeErrorCode(t, "一片内容都还没有发出，模型就出错了", body)

	model = newGradeModel()
	s := gradeOpen(t, gradeServe(t, NewServer(gradeConfig(model, log))), model, "差旅")
	gradeGive(t, s, broken)
	model.done = true // 模型出错之后，响应就应当结束
	frame := s.next(t, "发出过内容之后模型出错", "一个 error 事件")
	if frame.event != "error" {
		lessonkit.Fail(t, "发出过内容之后模型出错，应当发 error 事件", "event: error", frame.String())
	}
	gradeErrorCode(t, "error 事件的 data 不对", frame.data)
	if strings.Contains(body+frame.data, "10.0.0.8") {
		lessonkit.Fail(t, "模型错误的原文里有内部地址，不应当发给客户端", "一句给用户看的说明", body+frame.data)
	}
	if !strings.Contains(log.String(), secret) {
		lessonkit.Fail(t, "模型出错的原因应当写进日志", "日志里有 "+secret, log.String())
	}
	s.finish(t, "error ")
}

func TestDisconnect(t *testing.T) {
	for _, scene := range []struct {
		name   string
		pieces int
	}{{"收到第 1 片之后", 1}, {"第 1 片还没来的时候", 0}} {
		model := newGradeModel()
		server := NewServer(gradeConfig(model, io.Discard))
		inner := server.Handler
		var left atomic.Int64
		server.Handler = http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			defer left.Add(1)
			inner.ServeHTTP(w, r)
		})
		base := gradeServe(t, server)
		if scene.pieces > 0 {
			gradeOpen(t, base, model, "差旅").leave()
		} else {
			ctx, cancel := context.WithCancel(context.Background())
			req, _ := http.NewRequestWithContext(ctx, http.MethodPost, base+"/api/chat", strings.NewReader(gradeQuestion))
			gone := make(chan struct{})
			go func() {
				defer close(gone)
				if resp, err := gradeClient(t).Do(req); err == nil {
					resp.Body.Close()
				}
			}()
			select {
			case <-model.started:
			case <-time.After(gradeLimit):
				lessonkit.Fail(t, "发出对话请求之后，处理函数没有调用模型", "调用 Model.Stream", fmt.Sprintf("等了 %v 也没有调用", gradeLimit))
			}
			cancel()
			<-gone
		}
		select {
		case <-model.cancelled:
		case <-time.After(gradeLimit):
			lessonkit.Fail(t, scene.name+"客户端断开了，模型还在生成", "传给 Model.Stream 的 ctx 马上取消", fmt.Sprintf("等了 %v，ctx 还没有取消", gradeLimit))
		}
		lessonkit.Eventually(t, gradeLimit, scene.name+"客户端断开了，处理函数一直没有返回", "处理函数返回", func() (bool, any) { return left.Load() == 1, "还在运行" })
	}
	gradeStalled(t)
}

// gradeStalled 检查客户端连着、但一直不收内容的情况。
func gradeStalled(t *testing.T) {
	model := newGradeModel()
	cfg := gradeConfig(model, io.Discard)
	cfg.EventTimeout = 200 * time.Millisecond
	conn := gradeDial(t, gradeServe(t, NewServer(cfg)))
	fmt.Fprintf(conn, "POST /api/chat HTTP/1.1\r\nHost: localhost\r\nContent-Length: %d\r\n\r\n%s", len(gradeQuestion), gradeQuestion)
	big := Piece{Text: strings.Repeat("a", 8<<20)} // 几片就能装满连接两头的缓冲区
	timer := time.NewTimer(2 * gradeLimit)
	defer timer.Stop()
	for {
		select {
		case model.pieces <- big:
		case <-model.cancelled:
			return
		case <-timer.C:
			lessonkit.Fail(t, "客户端连着，但一直不收内容，处理函数停在写响应那里，模型也一直停不下来",
				"写一个事件超过 EventTimeout（这里是 200 毫秒）就放弃，处理函数返回",
				fmt.Sprintf("等了 %v 还没有放弃。", 2*gradeLimit)+gradeUnwrapHint(t, "检查是不是每次写之前都用 http.NewResponseController(w).SetWriteDeadline 设了期限"))
		}
	}
}

func gradeDial(t *testing.T, base string) net.Conn {
	t.Helper()
	conn, err := net.Dial("tcp", strings.TrimPrefix(base, "http://"))
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	return conn
}

func TestHeartbeat(t *testing.T) {
	const limit = 500 * time.Millisecond
	model := newGradeModel()
	cfg := gradeConfig(model, io.Discard)
	cfg.Heartbeat = 30 * time.Millisecond
	cfg.EventTimeout = limit
	server := NewServer(cfg)
	server.WriteTimeout = limit // 每次写之前都延长期限的话，它不起作用
	s := gradeOpen(t, gradeServe(t, server), model, "正在查")

	begin := time.Now()
	timer := time.NewTimer(gradeLimit)
	defer timer.Stop()
	for got := 0; got < 3 || time.Since(begin) < 2*limit; {
		select {
		case frame := <-s.frames:
			if frame.end && time.Since(begin) < limit/2 {
				lessonkit.Fail(t, "模型还没有说完，流就结束了", "没有新内容时发心跳，流一直开着", s.cut(t, frame))
			}
			if frame.end {
				lessonkit.Fail(t, "流持续得比写期限久，中途断了", "每写一个事件都重新定期限，流多长都不断",
					fmt.Sprintf("%.1f 秒时%s。EventTimeout 和 http.Server 的 WriteTimeout 这里都是 %v。", time.Since(begin).Seconds(), frame, limit)+
						gradeUnwrapHint(t, "检查是不是每次写之前都用 SetWriteDeadline 延长了期限，而不是只定一次"))
			}
			if !frame.comment {
				lessonkit.Fail(t, "模型没有新内容，只应当收到心跳", "冒号开头的注释行", frame.String())
			}
			got++
		case <-timer.C:
			lessonkit.Fail(t, "Heartbeat 是 30 毫秒，模型一直没有新内容，心跳不够", fmt.Sprintf("%v 内至少 3 次", gradeLimit), fmt.Sprintf("%d 次", got))
		}
	}
	gradeGive(t, s, Piece{Text: "查到了"})
	s.delta(t, "发过心跳之后，模型又给出一片", "查到了")
	s.done(t)
}

// gradeTimeoutAnswer 检查请求体超时之后，断开之前回了什么。
func gradeTimeoutAnswer(t *testing.T, answer []byte) {
	t.Helper()
	const note = "请求体停在一半，超过了 ReadTimeout"
	const expected = "先回 408，错误码是 request_timeout，再断开"
	resp, err := http.ReadResponse(bufio.NewReader(bytes.NewReader(answer)), nil)
	if err != nil {
		lessonkit.Fail(t, note+"，连接断开之前没有收到响应", expected, fmt.Sprintf("收到 %q", answer))
	}
	raw, _ := io.ReadAll(resp.Body)
	body := strings.TrimSpace(string(raw))
	if resp.StatusCode != http.StatusRequestTimeout {
		lessonkit.Fail(t, note+"，状态码不对。这时读请求体返回的错误是 os.ErrDeadlineExceeded，用 errors.Is 认出来", expected,
			fmt.Sprintf("%d，响应体 %s", resp.StatusCode, body))
	}
	gradeNoRawError(t, note, body)
	lessonkit.Equal(t, note+"，错误码不对", "request_timeout", gradeErrorCode(t, note, body))
}

func TestSlowRequest(t *testing.T) {
	const limit = 200 * time.Millisecond
	head := "POST /api/chat HTTP/1.1\r\nHost: localhost\r\nContent-Length: 500\r\n"
	for _, scene := range []struct {
		name, sent, setting string
		set                 func(*Config)
	}{
		{"请求头停在一半", head, "HeaderTimeout", func(c *Config) { c.HeaderTimeout = limit }},
		{"请求头发完了，请求体停在一半", head + "\r\n{\"messages\":[", "ReadTimeout", func(c *Config) { c.ReadTimeout = limit }},
	} {
		model := newGradeModel()
		cfg := gradeConfig(model, io.Discard)
		scene.set(&cfg)
		s := gradeOpen(t, gradeServe(t, NewServer(cfg)), model, "第一片")

		// 慢请求用另一个服务和模型，免得和上面的流互相影响
		cfg.Model = newGradeModel()
		conn := gradeDial(t, gradeServe(t, NewServer(cfg)))
		fmt.Fprint(conn, scene.sent)
		_ = conn.SetReadDeadline(time.Now().Add(gradeLimit))
		answer, err := io.ReadAll(conn)
		if errors.Is(err, os.ErrDeadlineExceeded) {
			lessonkit.Fail(t, fmt.Sprintf("%s，%s 是 %v，连接却一直开着", scene.name, scene.setting, limit),
				"服务端断开这条连接", fmt.Sprintf("等了 %v 还没有断开", gradeLimit))
		}
		if scene.setting == "ReadTimeout" {
			gradeTimeoutAnswer(t, answer)
		}

		time.Sleep(limit) // 这时流已经持续得比限时久
		note := fmt.Sprintf("%s 只限制收请求的时间，正在进行的流不应当受影响", scene.setting)
		select {
		case <-model.cancelled:
			lessonkit.Fail(t, note, "流可以一直开着", s.cut(t, gradeFrame{end: true}))
		default:
		}
		gradeGive(t, s, Piece{Text: "第二片"})
		s.delta(t, note, "第二片")
	}
}

func TestShutdown(t *testing.T) {
	gradeShutdownWaits(t)
	gradeShutdownStream(t)
	gradeShutdownGrace(t)
}

// gradeRun 运行 Run，返回地址、停止它的函数和它的返回值。
func gradeRun(t *testing.T, server *http.Server, grace time.Duration) (base string, stop func(), done chan error) {
	t.Helper()
	server.ErrorLog = slog.NewLogLogger(slog.NewTextHandler(io.Discard, nil), slog.LevelError)
	ln, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(func() { cancel(); _ = server.Close() })
	done = make(chan error, 1)
	go func() { done <- Run(ctx, server, ln, grace) }()
	return "http://" + ln.Addr().String(), cancel, done
}

func gradeShutdownWaits(t *testing.T) {
	entered, release := make(chan struct{}), make(chan struct{})
	server := &http.Server{Handler: http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		close(entered)
		<-release
		fmt.Fprint(w, "做完了")
	})}
	base, stop, done := gradeRun(t, server, time.Minute)
	type answer struct {
		body string
		err  error
	}
	got := make(chan answer, 1)
	go func() {
		resp, err := gradeClient(t).Get(base)
		if err != nil {
			got <- answer{err: err}
			return
		}
		defer resp.Body.Close()
		body, err := io.ReadAll(resp.Body)
		got <- answer{string(body), err}
	}()
	select {
	case <-entered:
	case err := <-done:
		lessonkit.Fail(t, "还没有让它停，Run 就返回了", "一直提供服务", fmt.Sprintf("返回了 %v", err))
	case <-time.After(gradeLimit):
		lessonkit.Fail(t, "Run 启动之后，请求没有得到处理", "Run 在给它的 listener 上提供服务", "请求一直没有到达处理函数")
	}
	stop()
	lessonkit.Eventually(t, gradeLimit, "已经让 Run 停下，新的连接还能进来", "不再接受新连接", func() (bool, any) {
		conn, err := net.DialTimeout("tcp", strings.TrimPrefix(base, "http://"), time.Second)
		if err == nil {
			conn.Close()
		}
		return err != nil, "新连接成功了"
	})
	select {
	case err := <-done:
		lessonkit.Fail(t, "还有一个请求没做完，Run 就返回了，程序会跟着退出", "等这个请求结束再返回", fmt.Sprintf("提前返回了 %v", err))
	case <-time.After(50 * time.Millisecond):
	}
	close(release)
	select {
	case a := <-got:
		lessonkit.NoError(t, "停止的时候正在处理的请求，应当正常完成", a.err)
		lessonkit.Equal(t, "停止的时候正在处理的请求，响应不完整", "做完了", a.body)
	case <-time.After(gradeLimit):
		lessonkit.Fail(t, "停止的时候正在处理的请求没有得到响应", "正常完成", "一直没有收到响应")
	}
	select {
	case err := <-done:
		lessonkit.NoError(t, "全部请求都做完了，Run 正常停止不应当返回错误", err)
	case <-time.After(gradeLimit):
		lessonkit.Fail(t, "全部请求都做完了，Run 还没有返回", "返回 nil", "一直没有返回")
	}
}

func gradeShutdownStream(t *testing.T) {
	model := newGradeModel()
	base, stop, done := gradeRun(t, NewServer(gradeConfig(model, io.Discard)), time.Minute)
	s := gradeOpen(t, base, model, "差旅")
	stop()
	var frame gradeFrame
	select {
	case frame = <-s.frames:
	case <-time.After(gradeLimit):
		lessonkit.Fail(t, "服务开始关闭，正在进行的流没有得到通知，Run 会一直等它", "一个 error 事件，code 是 service_unavailable",
			fmt.Sprintf("等了 %v，什么都没有收到", gradeLimit))
	}
	if frame.end {
		lessonkit.Fail(t, "服务开始关闭，正在进行的流没有收到 error 事件就断了", "先发 event: error，code 是 service_unavailable，再结束", s.cut(t, frame))
	}
	model.done = true // 收到通知之后，响应就应当结束
	if frame.event != "error" {
		lessonkit.Fail(t, "服务开始关闭，正在进行的流应当收到 error 事件", "event: error", frame.String())
	}
	lessonkit.Equal(t, "服务关闭时，error 事件的 code 不对", "service_unavailable", gradeErrorCode(t, "服务关闭时", frame.data))
	s.finish(t, "error ")
	select {
	case err := <-done:
		lessonkit.NoError(t, "流都结束了，Run 正常停止不应当返回错误", err)
	case <-time.After(gradeLimit):
		lessonkit.Fail(t, "流都结束了，Run 还没有返回", "返回 nil", "一直没有返回")
	}
}

func gradeShutdownGrace(t *testing.T) {
	entered, left := make(chan struct{}), make(chan struct{})
	server := &http.Server{Handler: http.HandlerFunc(func(_ http.ResponseWriter, r *http.Request) {
		close(entered)
		<-r.Context().Done()
		close(left)
	})}
	base, stop, done := gradeRun(t, server, 100*time.Millisecond)
	go func() {
		if resp, err := gradeClient(t).Get(base); err == nil {
			resp.Body.Close()
		}
	}()
	select {
	case <-entered:
	case <-time.After(gradeLimit):
		lessonkit.Fail(t, "Run 启动之后，请求没有得到处理", "Run 在给它的 listener 上提供服务", "请求一直没有到达处理函数")
	}
	stop()
	select {
	case err := <-done:
		lessonkit.WantError(t, "有一个请求一直不结束，超过 grace 后 Run 应当返回错误", err)
	case <-time.After(gradeLimit):
		lessonkit.Fail(t, "有一个请求一直不结束，grace 是 100 毫秒，Run 却一直在等", "超过 grace 就返回", fmt.Sprintf("等了 %v 还没有返回", gradeLimit))
	}
	select {
	case <-left:
	case <-time.After(gradeLimit):
		lessonkit.Fail(t, "超过 grace 之后，没做完的请求还占着连接", "用 server.Close 断开它，处理函数收到取消", "处理函数还在等")
	}
}
