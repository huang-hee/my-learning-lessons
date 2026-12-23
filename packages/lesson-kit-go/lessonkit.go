// Package lessonkit 是 Go 课判题代码共用的辅助函数：写三段式说明、限时调用、检查错误、检查 goroutine 泄漏。
//
// 判题适配器（packages/lesson-cli/src/go.ts）用工作区模式把它接进练习的临时副本，
// 判题代码直接 import "mll.local/lessonkit"，练习的 go.mod 不用改。
package lessonkit

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"reflect"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
)

// 判题适配器从标准输出里读这个前缀开头的行。Output 会临时换掉 os.Stdout，所以先记住原来的。
const reportPrefix = "\x02lessonkit"

var stdout = os.Stdout

type report struct {
	Message  string `json:"message"`
	Expected string `json:"expected"`
	Actual   string `json:"actual"`
	// Build 是编译学习者自己写的测试时的输出，由判题适配器写成中文说明
	Build string `json:"build,omitempty"`
}

func emit(r report) {
	data, err := json.Marshal(r)
	if err != nil {
		return
	}
	// 前面可能有没换行的输出，先换行；一次写完，免得和其他 goroutine 的输出交错
	fmt.Fprintf(stdout, "\n%s%s\n", reportPrefix, data)
}

// Fail 用三段式说明结束这条用例：发生了什么、期望、实际。
// expected 和 actual 是字符串时原样显示，其他类型用 Format 显示。
func Fail(t testing.TB, note string, expected, actual any) {
	t.Helper()
	r := report{Message: note, Expected: text(expected), Actual: text(actual)}
	emit(r)
	t.Fatalf("%s\n期望：%s\n实际：%s", r.Message, r.Expected, r.Actual)
}

// Environment 说明问题出在这台电脑上（端口被占、连到了别的程序）并结束这条用例：
// 整次判题没有结论，不算练习没有满足要求，判题命令会自动再判一次。
func Environment(t testing.TB, problem string) {
	t.Helper()
	if path := os.Getenv("MLL_JUDGE_ENVIRONMENT"); path != "" {
		if err := os.WriteFile(path, []byte(problem), 0o600); err != nil {
			t.Logf("写不了 %s：%v", path, err)
		}
	}
	Fail(t, problem, "判题的环境正常", "这不是练习代码的问题")
}

// Listen 在 127.0.0.1 上监听一个系统分配的端口，用例结束时关掉。只监听这一个地址，
// 连 127.0.0.1 就一定连到它；监听所有地址（":0"）时，请求可能被占着同一个端口的别的程序接走。
func Listen(t testing.TB) net.Listener {
	t.Helper()
	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		Environment(t, fmt.Sprintf("判题在 127.0.0.1 上监听不了端口：%v", err))
	}
	t.Cleanup(func() { _ = listener.Close() })
	return listener
}

// Equal 在 actual 和 expected 不相等时结束用例。用 reflect.DeepEqual 比较，两边的类型也要相同。
func Equal(t testing.TB, note string, expected, actual any) {
	t.Helper()
	if reflect.DeepEqual(expected, actual) {
		return
	}
	want, got := Format(expected), Format(actual)
	if want == got {
		// 看起来一样但不相等，多半是类型不同
		want, got = describeKind(expected, want), describeKind(actual, got)
	}
	Fail(t, note, want, got)
}

// NoError 在 err 不是 nil 时结束用例。
func NoError(t testing.TB, note string, err error) {
	t.Helper()
	failTypedNil(t, note, "不返回错误（nil）", err)
	if err == nil {
		return
	}
	var timeout interface{ Timeout() bool }
	if errors.As(err, &timeout) && timeout.Timeout() {
		// 判题自己设的限时到了（http.Client.Timeout、context.WithTimeout），不是代码返回了错误
		Fail(t, note, "在限时内等到结果", "等到超时也没有等到（"+errorText(err)+"）")
	}
	Fail(t, note, "不返回错误（nil）", "返回了错误："+errorText(err))
}

// WantError 在 err 是 nil 时结束用例：这里应当出错。
func WantError(t testing.TB, note string, err error) {
	t.Helper()
	failTypedNil(t, note, "返回一个错误", err)
	if err == nil {
		Fail(t, note, "返回一个错误", "返回了 nil，没有报错")
	}
}

// ErrorIs 检查 errors.Is(err, target)。
func ErrorIs(t testing.TB, note string, err, target error) {
	t.Helper()
	want := fmt.Sprintf("errors.Is 能认出「%s」", errorText(target))
	failTypedNil(t, note, want, err)
	if errors.Is(err, target) {
		return
	}
	Fail(t, note, want, describeError(err, "返回的错误里找不到它"))
}

// ErrorAs 检查 errors.As 能取出类型为 E 的错误，并返回它。
func ErrorAs[E error](t testing.TB, note string, err error) E {
	t.Helper()
	want := fmt.Sprintf("errors.As 能取出 %s", reflect.TypeFor[E]())
	failTypedNil(t, note, want, err)
	var target E
	if !errors.As(err, &target) {
		Fail(t, note, want, describeError(err, "返回的错误里没有这个类型"))
	}
	return target
}

func describeError(err error, problem string) string {
	if err == nil {
		return "返回了 nil，没有报错"
	}
	return fmt.Sprintf("%s：%s（类型 %T）", problem, errorText(err), err)
}

// failTypedNil 识别「装着空指针的 error」：接口里有类型、没有值，所以不等于 nil。
// 这时调用它的 Error、Unwrap 多半会 panic，要在 errors.Is 之前检查。
func failTypedNil(t testing.TB, note, expected string, err error) {
	t.Helper()
	if !isTypedNil(err) {
		return
	}
	Fail(t, note, expected, typedNilText(err))
}

func isTypedNil(value any) bool {
	rv := reflect.ValueOf(value)
	switch rv.Kind() {
	case reflect.Pointer, reflect.Map, reflect.Slice, reflect.Func, reflect.Chan:
		return rv.IsNil()
	}
	return false
}

func typedNilText(err error) string {
	name := fmt.Sprintf("%T", err)
	// 练习自己的类型不带包名，和学习者在代码里写的一样
	if rt := reflect.TypeOf(err); rt.Kind() == reflect.Pointer && isLearnerPackage(rt.Elem().PkgPath()) {
		name = "*" + rt.Elem().Name()
	}
	return fmt.Sprintf("返回的 error 里装着一个空的 %[1]s，所以它不等于 nil。"+
		"通常是函数里写了 var e %[1]s，最后 return e：没有错误时直接写 return nil", name)
}

func isLearnerPackage(path string) bool {
	module := os.Getenv("LESSONKIT_MODULE")
	return module != "" && (path == module || strings.HasPrefix(path, module+"/"))
}

// errorText 取错误的内容；练习代码的 Error 方法自己 panic 时说明这一点。
func errorText(err error) (text string) {
	if err == nil {
		return "nil"
	}
	defer func() {
		if problem := recover(); problem != nil {
			text = fmt.Sprintf("%T，但它的 Error 方法 panic 了：%v", err, problem)
		}
	}()
	return err.Error()
}

// Within 在新的 goroutine 里运行 call，超过 limit 还没返回就结束用例，并说明卡在练习代码的哪一行。
// call 里可以调用本包的函数和 t.Fatal。返回值用闭包外面的变量接。
func Within(t testing.TB, limit time.Duration, note string, call func()) {
	t.Helper()
	done := make(chan struct{})
	returned := false
	go func() {
		// call 里调用了 t.FailNow 时，Goexit 也会执行到这里
		defer close(done)
		call()
		returned = true
	}()
	timer := time.NewTimer(limit)
	defer timer.Stop()
	select {
	case <-done:
		if !returned {
			// 说明已经由 call 里的 Fail 写好了，这里只让用例所在的 goroutine 也停下
			t.FailNow()
		}
	case <-timer.C:
		Fail(t, note, seconds(limit)+"内返回", "一直没有返回。"+describeStuck())
	}
}

// Eventually 每隔几毫秒检查一次，直到 check 返回 true；超过 limit 仍不满足就结束用例。
// check 的第二个返回值是当前的实际情况，写进说明。
func Eventually(t testing.TB, limit time.Duration, note string, expected any, check func() (bool, any)) {
	t.Helper()
	deadline := time.Now().Add(limit)
	for {
		ok, actual := check()
		if ok {
			return
		}
		if time.Now().After(deadline) {
			Fail(t, note, expected, fmt.Sprintf("%s后仍是：%s", seconds(limit), text(actual)))
		}
		time.Sleep(2 * time.Millisecond)
	}
}

// NoLeaks 在用例开头调用：用例结束时，练习代码启动的 goroutine 应当都已退出，最多等 1 秒。
// 用例已经因为别的原因失败时不再检查。
func NoLeaks(t testing.TB) {
	t.Helper()
	before := map[string]bool{}
	for _, g := range goroutines() {
		before[g.id] = true
	}
	t.Cleanup(func() {
		if t.Failed() {
			return
		}
		deadline := time.Now().Add(time.Second)
		for {
			var left []goroutine
			for _, g := range goroutines() {
				if !before[g.id] && g.learner() {
					left = append(left, g)
				}
			}
			if len(left) == 0 {
				return
			}
			if time.Now().After(deadline) {
				emit(report{
					Message:  "用例结束后还有 goroutine 没有退出（goroutine 泄漏）",
					Expected: "练习代码启动的 goroutine 都能结束",
					Actual:   fmt.Sprintf("1 秒后还剩 %d 个：\n%s", len(left), describeAll(left)),
				})
				t.Errorf("还有 %d 个 goroutine 没有退出", len(left))
				return
			}
			time.Sleep(5 * time.Millisecond)
		}
	})
}

var capture sync.Mutex

// Output 运行 call，返回这期间写到标准输出（os.Stdout）的内容。
func Output(t testing.TB, call func()) string {
	t.Helper()
	capture.Lock()
	defer capture.Unlock()
	reader, writer, err := os.Pipe()
	if err != nil {
		t.Fatalf("判题环境不能创建管道：%v", err)
	}
	defer reader.Close()
	written := make(chan string, 1)
	go func() {
		data, _ := io.ReadAll(reader)
		written <- string(data)
	}()
	original := os.Stdout
	os.Stdout = writer
	func() {
		// call 里结束了用例或 panic 时也要还原
		defer func() {
			os.Stdout = original
			writer.Close()
		}()
		call()
	}()
	return <-written
}

// Format 把值写成学习者看得懂的样子：字符串带引号，结构体带字段名，错误显示类型和内容。
func Format(value any) string {
	if value == nil {
		return "nil"
	}
	rv := reflect.ValueOf(value)
	switch rv.Kind() {
	case reflect.Pointer, reflect.Map, reflect.Func, reflect.Chan, reflect.Slice:
		if rv.IsNil() {
			if err, ok := value.(error); ok {
				return typedNilText(err)
			}
			return fmt.Sprintf("nil（%T）", value)
		}
	}
	switch v := value.(type) {
	case error:
		return fmt.Sprintf("%s（类型 %T）", errorText(v), v)
	case fmt.Stringer:
		return v.String()
	}
	switch rv.Kind() {
	case reflect.String:
		return strconv.Quote(rv.String())
	case reflect.Slice, reflect.Array:
		parts := make([]string, rv.Len())
		for i := range parts {
			parts[i] = formatElement(rv.Index(i))
		}
		return "[" + strings.Join(parts, ", ") + "]"
	case reflect.Pointer:
		if rv.Elem().Kind() == reflect.Struct {
			return "&" + formatElement(rv.Elem())
		}
	}
	return fmt.Sprintf("%+v", value)
}

func formatElement(v reflect.Value) string {
	if v.CanInterface() {
		return Format(v.Interface())
	}
	return fmt.Sprintf("%+v", v)
}

func text(value any) string {
	if s, ok := value.(string); ok {
		return s
	}
	return Format(value)
}

func describeKind(value any, shown string) string {
	return fmt.Sprintf("%s（类型 %T）", shown, value)
}

func seconds(d time.Duration) string {
	return strconv.FormatFloat(d.Seconds(), 'g', 3, 64) + " 秒"
}
