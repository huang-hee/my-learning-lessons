// 租约到期只收回交结果的权限，收不回已经发出去的请求。
// 这里比较四种做法：两个 worker 都碰到下游时，最后会有几张工单。
package main

import (
	"fmt"
	"time"
)

const leaseFor = time.Minute

var start = time.Date(2026, 1, 1, 10, 0, 0, 0, time.UTC)

// region downstream

// ticketAPI 代表另一个系统里的工单接口，它看不到我们的租约。
type ticketAPI struct {
	tickets  int
	byJob    map[string]bool // 按业务键去重时用
	newest   int             // 按令牌拒绝时用：见过的最大尝试号
	useKey   bool
	useToken bool
}

func (api *ticketAPI) create(jobID string, attempt int) string {
	if api.useToken {
		if attempt < api.newest {
			return "拒绝：令牌比见过的小"
		}
		api.newest = attempt
	}
	if api.useKey {
		if api.byJob[jobID] {
			return "返回已有的工单"
		}
		api.byJob[jobID] = true
	}
	api.tickets++
	return "新建一张工单"
}

// endregion downstream

// region lease

// lease 是队列这一侧的记录：现在轮到第几次尝试，到什么时候为止。
type lease struct {
	attempt int
	until   time.Time
}

func (l *lease) claim(now time.Time) int {
	l.attempt++
	l.until = now.Add(leaseFor)
	return l.attempt
}

func (l *lease) valid(attempt int, now time.Time) bool {
	return attempt == l.attempt && now.Before(l.until)
}

// endregion lease

type way struct {
	name   string
	api    ticketAPI
	sameDB bool // 工单和任务状态在同一个库里，一次提交
}

// region race

// run 让 A 在 aCallsAt 调下游，A 的租约到期时 B 已经接手，并在 10:01:30 调下游。
func run(w way, aCallsAt time.Time) {
	var l lease
	w.api.byJob = map[string]bool{}
	call := func(worker string, attempt int, now time.Time) {
		var result string
		switch {
		case !w.sameDB:
			result = w.api.create("job-1", attempt)
		case l.valid(attempt, now):
			w.api.tickets++
			result = "工单和成功状态一起提交"
		default:
			result = "整个事务回滚：租约无效"
		}
		fmt.Printf("  %s  %s（第 %d 次尝试）%s\n", now.Format(time.TimeOnly), worker, attempt, result)
	}

	a := l.claim(start)
	takeOver := start.Add(leaseFor)
	bCallsAt := takeOver.Add(30 * time.Second)
	if aCallsAt.Before(takeOver) {
		// A 调完下游，还没来得及交回结果，机器就卡住了。同库时结果和工单是同一次提交，这里还没提交
		if w.sameDB {
			fmt.Printf("  %s  A（第 %d 次尝试）改好了数据，还没提交就卡住\n", aCallsAt.Format(time.TimeOnly), a)
		} else {
			call("A", a, aCallsAt)
		}
	}
	b := l.claim(takeOver)
	call("B", b, bCallsAt)
	if w.sameDB || !aCallsAt.Before(takeOver) {
		call("A", a, start.Add(2*time.Minute))
	}
	fmt.Printf("  工单数：%d\n", w.api.tickets)
}

// endregion race

func main() {
	ways := []way{
		{name: "什么都不做"},
		{name: "下游按业务键去重", api: ticketAPI{useKey: true}},
		{name: "下游拒绝旧令牌", api: ticketAPI{useToken: true}},
		{name: "工单和状态同库提交", sameDB: true},
	}
	fmt.Println("第 1 幕　A 在 10:00:59 调了下游，10:01:00 租约到期")
	for _, w := range ways {
		fmt.Println(w.name)
		run(w, start.Add(59*time.Second))
	}
	fmt.Println()
	fmt.Println("第 2 幕　A 卡住了，10:02:00 醒来才去调下游")
	for _, w := range ways {
		fmt.Println(w.name)
		run(w, start.Add(2*time.Minute))
	}
}
