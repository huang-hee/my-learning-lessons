// 两个租户、三个用户，一个用户先排了四个任务。比较「先来先做」和「轮流领取」的次序。
package main

import (
	"cmp"
	"fmt"
	"slices"
)

type task struct {
	tenant, subject, name string
	readyAt               int // 提交的先后
	started               int // 第几个开始执行，0 表示还没有
	running               bool
}

// region usage

// usage 汇总一个租户或一个用户：正在执行几个，最近一次开始执行排在第几。
type usage struct {
	running    int
	lastServed int
}

func usageOf(tasks []*task, belongs func(*task) bool) usage {
	var u usage
	for _, t := range tasks {
		if !belongs(t) {
			continue
		}
		if t.running {
			u.running++
		}
		u.lastServed = max(u.lastServed, t.started)
	}
	return u
}

func (u usage) compare(other usage) int {
	return cmp.Or(cmp.Compare(u.running, other.running), cmp.Compare(u.lastServed, other.lastServed))
}

// endregion usage

// region order
func fifo(_ []*task, a, b *task) int {
	return cmp.Compare(a.readyAt, b.readyAt)
}

func fair(tasks []*task, a, b *task) int {
	tenant := func(name string) usage {
		return usageOf(tasks, func(t *task) bool { return t.tenant == name })
	}
	subject := func(of *task) usage {
		return usageOf(tasks, func(t *task) bool { return t.tenant == of.tenant && t.subject == of.subject })
	}
	return cmp.Or(
		tenant(a.tenant).compare(tenant(b.tenant)),
		subject(a).compare(subject(b)),
		cmp.Compare(a.readyAt, b.readyAt),
	)
}

// endregion order

func newTasks() []*task {
	tasks := []*task{
		{tenant: "甲公司", subject: "小王", name: "小王-1"},
		{tenant: "甲公司", subject: "小王", name: "小王-2"},
		{tenant: "甲公司", subject: "小王", name: "小王-3"},
		{tenant: "甲公司", subject: "小王", name: "小王-4"},
		{tenant: "甲公司", subject: "小李", name: "小李-1"},
		{tenant: "乙公司", subject: "老陈", name: "老陈-1"},
		{tenant: "乙公司", subject: "老陈", name: "老陈-2"},
	}
	for i, t := range tasks {
		t.readyAt = i
	}
	return tasks
}

// drain 用两个名额把任务做完：先占满，之后每做完一个就领下一个。
func drain(order func([]*task, *task, *task) int) []string {
	tasks := newTasks()
	var names []string
	var running []*task
	for len(names) < len(tasks) {
		if len(running) == 2 {
			running[0].running = false
			running = running[1:]
		}
		var waiting []*task
		for _, t := range tasks {
			if t.started == 0 {
				waiting = append(waiting, t)
			}
		}
		next := slices.MinFunc(waiting, func(a, b *task) int { return order(tasks, a, b) })
		names = append(names, next.name)
		next.started, next.running = len(names), true
		running = append(running, next)
	}
	return names
}

func main() {
	first, turns := drain(fifo), drain(fair)
	fmt.Println("次序  先来先做  轮流领取")
	for i := range first {
		fmt.Printf("%-4d  %s    %s\n", i+1, first[i], turns[i])
	}
}
