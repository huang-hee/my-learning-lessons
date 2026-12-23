package lessonkit

import (
	"fmt"
	"os"
	"runtime"
	"slices"
	"strconv"
	"strings"
)

// frame 是调用栈里的一层。
type frame struct {
	// 函数名，不带参数，如 net/http.(*Client).Do
	call string
	file string
	line string
}

type goroutine struct {
	id    string
	state string
	// 从里到外的调用；最后可能还有启动它的那一行
	frames  []frame
	creator *frame
}

// goroutines 读出当前所有 goroutine 的调用栈。runtime.Stack 会先让它们都停下，
// 所以正在死循环的 goroutine 也能看到停在哪一行（go test 自带的超时看不到）。
func goroutines() []goroutine {
	buf := make([]byte, 1<<20)
	for {
		n := runtime.Stack(buf, true)
		if n < len(buf) || len(buf) >= 64<<20 {
			buf = buf[:n]
			break
		}
		buf = make([]byte, 2*len(buf))
	}
	var all []goroutine
	for _, block := range strings.Split(string(buf), "\n\n") {
		if g, ok := parseGoroutine(block); ok {
			all = append(all, g)
		}
	}
	return all
}

func parseGoroutine(block string) (goroutine, bool) {
	lines := strings.Split(strings.TrimSpace(block), "\n")
	// 首行如「goroutine 7 [chan receive, 2 minutes]:」，之后每层两行：函数名、文件和行号
	head, ok := strings.CutPrefix(lines[0], "goroutine ")
	if !ok {
		return goroutine{}, false
	}
	id, rest, _ := strings.Cut(head, " ")
	_, state, _ := strings.Cut(rest, "[")
	state, _, _ = strings.Cut(state, "]")
	state, _, _ = strings.Cut(state, ",")
	g := goroutine{id: id, state: state}
	for i := 1; i+1 < len(lines); i += 2 {
		location, _, _ := strings.Cut(strings.TrimSpace(lines[i+1]), " +0x")
		colon := strings.LastIndex(location, ":")
		if colon < 0 {
			break
		}
		call := lines[i]
		if end := strings.LastIndex(call, "("); end > 0 {
			call = call[:end]
		}
		f := frame{call: call, file: location[:colon], line: location[colon+1:]}
		if strings.HasPrefix(lines[i], "created by ") {
			g.creator = &f
			break
		}
		g.frames = append(g.frames, f)
	}
	return g, true
}

// 判题以 -trimpath 编译，调用栈里的文件写成「模块路径/相对路径」。
func (f frame) learner() bool {
	module := os.Getenv("LESSONKIT_MODULE")
	return module != "" && strings.HasPrefix(f.file, module+"/") && !strings.HasSuffix(f.file, "_test.go")
}

func (f frame) String() string {
	file := strings.TrimPrefix(f.file, os.Getenv("LESSONKIT_MODULE")+"/")
	return fmt.Sprintf("%s%s 第 %s 行", os.Getenv("LESSONKIT_DISPLAY"), file, f.line)
}

// at 是停在练习代码的哪一行（最里面的一层）；没有停在练习代码里时为 nil。
func (g goroutine) at() *frame {
	for i := range g.frames {
		if g.frames[i].learner() {
			return &g.frames[i]
		}
	}
	return nil
}

func (g goroutine) learner() bool {
	return g.at() != nil || g.creator != nil && g.creator.learner()
}

// recursing 是练习代码里的某一行在调用栈里反复出现：它在不停地调用自己。
// 最里面一层可能停在函数开头，所以数它外面那一层；找到时把 at 改成调用自己的那一行。
func (g goroutine) recursing(at *frame) bool {
	counts := map[frame]int{}
	for _, f := range g.frames {
		if !f.learner() {
			continue
		}
		counts[f]++
		// 调用栈很深时 runtime.Stack 只列出最里和最外各 50 层
		if counts[f] == 20 {
			*at = f
			return true
		}
	}
	return false
}

// waitingFor 说明练习代码停在哪个别人写的函数里，如 http.(*Client).Do。那里面怎么等的（select、channel）
// 和练习代码无关，说出来反而让人去找自己没写过的 select。直接停在 channel、锁、time.Sleep 上时为空。
func (g goroutine) waitingFor() string {
	if g.state == "running" || g.state == "runnable" {
		return ""
	}
	inner := slices.IndexFunc(g.frames, frame.learner)
	if inner <= 0 {
		return ""
	}
	callee := g.frames[inner-1]
	for _, prefix := range []string{"runtime/", "internal/", "sync/", "time/"} {
		if strings.HasPrefix(callee.file, prefix) {
			return ""
		}
	}
	if strings.HasSuffix(callee.file, "_test.go") || strings.HasPrefix(callee.call, "mll.local/") {
		return "判题传给它的函数里，那个函数要等到放行或取消才返回"
	}
	text := fmt.Sprintf(" %s 这次调用里，它还没有返回", callee.call[strings.LastIndex(callee.call, "/")+1:])
	network := func(f frame) bool {
		return strings.HasPrefix(f.file, "net/") || strings.HasPrefix(f.file, "internal/poll/")
	}
	if slices.ContainsFunc(g.frames[:inner], network) {
		text += "：在等网络对端。要能提前结束，请求得带上 ctx 或设超时"
	}
	return text
}

func (g goroutine) describe() string {
	if at := g.at(); at != nil {
		if g.recursing(at) {
			return fmt.Sprintf("%s：一直在调用自己，递归没有停下来", at)
		}
		if waiting := g.waitingFor(); waiting != "" {
			return fmt.Sprintf("%s：停在%s", at, waiting)
		}
		return fmt.Sprintf("%s：%s", at, stateText(g.state))
	}
	return fmt.Sprintf("%s 启动的 goroutine：%s", g.creator, stateText(g.state))
}

// 状态的写法见 Go 源码 runtime/runtime2.go 的 waitReasonStrings
func stateText(state string) string {
	state, isNil := strings.CutSuffix(state, " (nil chan)")
	suffix := ""
	if isNil {
		suffix = "；这个 channel 是 nil，要先用 make 创建"
	}
	switch {
	case state == "running" || state == "runnable":
		return "一直在运行，可能是死循环"
	case state == "chan receive":
		return "在等 channel 的数据，没有人再发送，也没有人关闭它" + suffix
	case state == "chan send":
		return "在往 channel 里发送，没有人接收" + suffix
	case state == "select (no cases)":
		return "停在空的 select {}"
	case state == "select":
		return "在 select 里等，没有一个分支能继续"
	case state == "sleep":
		return "在 time.Sleep 里等"
	case strings.Contains(state, "WaitGroup"):
		return "在等 WaitGroup，Add 的次数比 Done 多"
	case strings.Contains(state, "Mutex"):
		return "在等锁：锁没有释放，或同一个 goroutine 重复加锁"
	case strings.Contains(state, "Cond"):
		return "在等 sync.Cond 的通知"
	case state == "semacquire":
		return "在等锁或 WaitGroup"
	case state == "IO wait":
		return "在等网络或管道的数据"
	}
	return "状态是 " + state
}

func describeAll(all []goroutine) string {
	counts := map[string]int{}
	var lines []string
	for _, g := range all {
		line := g.describe()
		if counts[line] == 0 {
			lines = append(lines, line)
		}
		counts[line]++
	}
	for i, line := range lines {
		if counts[line] > 1 {
			lines[i] = line + "（" + strconv.Itoa(counts[line]) + " 个 goroutine）"
		}
	}
	const limit = 5
	if len(lines) > limit {
		lines = append(lines[:limit], fmt.Sprintf("……还有 %d 处", len(lines)-limit))
	}
	return strings.Join(lines, "\n")
}

// describeStuck 列出练习代码里还没结束的 goroutine。
func describeStuck() string {
	var stuck []goroutine
	for _, g := range goroutines() {
		if g.learner() {
			stuck = append(stuck, g)
		}
	}
	if len(stuck) == 0 {
		return "没有停在练习代码里，判题在等练习代码应当给出的结果"
	}
	return "停在：\n" + describeAll(stuck)
}
