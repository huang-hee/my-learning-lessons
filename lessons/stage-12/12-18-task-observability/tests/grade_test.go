package tasklog

import (
	"errors"
	"fmt"
	"reflect"
	"sync"
	"testing"
	"time"

	"mll.local/lessonkit"
)

var gradeScope = Scope{TenantID: "t-sh", SubjectID: "reader-17", WorkspaceID: "w-23"}
var gradePlan = Plan{
	RunID: "run-f58", TraceID: "abcdef0123456789abcdef0123456789",
	Title: "上海住宿超标复核", Description: "补充说明。", Scenario: "timeout_once",
}

func gradeTime() time.Time {
	return time.Date(2026, 1, 2, 3, 4, 5, 0, time.FixedZone("UTC+8", 8*60*60))
}

func newGradeStore() *Store {
	return NewStore(gradeTime)
}

func gradeCheck(t *testing.T, symptom string, expected, actual any) {
	t.Helper()
	if !reflect.DeepEqual(expected, actual) {
		lessonkit.Fail(t, symptom, fmt.Sprint(expected), fmt.Sprint(actual))
	}
}

// gradeRun 给整条用例限时。方法里漏了解锁、持着锁又去拿同一把锁时，说明会指出停在哪一行。
func gradeRun(t *testing.T, body func()) {
	t.Helper()
	lessonkit.Within(t, 3*time.Second, "任务库的方法没有返回，多半是锁没有放开，或者持着锁又去拿同一把锁", body)
}

// gradeRace 让几个 goroutine 同时开始调用，全部返回后才返回。
// 核对和写入分两次加锁时，竞态检测看不出问题，只有两次调用正好交错才会出错，所以要配合 gradeRounds 使用。
func gradeRace(workers int, call func(worker int)) {
	ready := make(chan struct{})
	var group sync.WaitGroup
	for worker := range workers {
		group.Add(1)
		go func() {
			defer group.Done()
			<-ready
			call(worker)
		}()
	}
	close(ready)
	group.Wait()
}

// gradeRounds 反复运行 round：跑满 400 毫秒，不到 500 轮就继续，最多 1 秒。
// 两次调用交错的机会很小，没有竞态检测或机器很忙时更小，按时间跑才能在各种机器上都碰得到。
func gradeRounds(round func()) {
	started := time.Now()
	for n := 0; ; n++ {
		spent := time.Since(started)
		if spent >= time.Second || spent >= 400*time.Millisecond && n >= 500 {
			return
		}
		round()
	}
}

// gradePlans 给出几个运行编号不同的计划。每个 goroutine 依次操作它们，多一些交错的机会。
func gradePlans() [4]Plan {
	var plans [4]Plan
	for i := range plans {
		plans[i] = gradePlan
		plans[i].RunID = fmt.Sprintf("run-%d", i)
	}
	return plans
}

func gradeCreate(t *testing.T, s *Store, scope Scope, plan Plan) Job {
	t.Helper()
	job, created, err := s.Create(scope, plan)
	gradeCheck(t, "首次派发时没有建立任务", "created=true err=<nil>", fmt.Sprintf("created=%t err=%v", created, err))
	return job
}

func gradeProgress(t *testing.T, s *Store, job Job, attempt int, status, ticket string) {
	t.Helper()
	err := s.Record(gradeScope, job.RunID, job.ExecutionID, attempt, status, "工作记录 "+status, ticket)
	gradeCheck(t, fmt.Sprintf("这条进度没有写入：尝试号 %d，状态 %s", attempt, status), nil, err)
}

func gradeEvents(t *testing.T, s *Store, after int) []Event {
	t.Helper()
	events, err := s.Events(gradeScope, gradePlan.RunID, after)
	gradeCheck(t, "读取任务事件失败", nil, err)
	return events
}

func TestCreateAssociation(t *testing.T) {
	gradeRun(t, func() {
		s := newGradeStore()
		job := gradeCreate(t, s, gradeScope, gradePlan)
		gradeCheck(t, "建单返回的运行归属不一致", []string{gradePlan.RunID, gradeScope.WorkspaceID, gradePlan.TraceID, "queued"}, []string{job.RunID, job.WorkspaceID, job.TraceID, job.Status})
		gradeCheck(t, "任务或执行没有自己的编号", true, job.JobID != "" && job.ExecutionID != "")
		other := gradePlan
		other.RunID = "run-new"
		otherJob := gradeCreate(t, s, gradeScope, other)
		gradeCheck(t, "两个运行拿到相同的任务或执行编号", true, otherJob.JobID != job.JobID && otherJob.ExecutionID != job.ExecutionID)
	})
}

func TestDispatchReplay(t *testing.T) {
	gradeRun(t, func() {
		const workers = 16
		plans := gradePlans()
		gradeRounds(func() {
			s := newGradeStore()
			var jobs [workers][len(plans)]Job
			var created [workers][len(plans)]bool
			var errs [workers][len(plans)]error
			gradeRace(workers, func(worker int) {
				for i, plan := range plans {
					jobs[worker][i], created[worker][i], errs[worker][i] = s.Create(gradeScope, plan)
				}
			})
			for i := range plans {
				count := 0
				ids := make(map[string]bool)
				for worker := range workers {
					gradeCheck(t, "重试派发失败", nil, errs[worker][i])
					ids[jobs[worker][i].JobID] = true
					if created[worker][i] {
						count++
					}
				}
				gradeCheck(t, "一次运行被创建多次或没有创建。查找已有任务和保存新任务要在同一次加锁里完成", 1, count)
				gradeCheck(t, "并发重复派发返回了另一份任务", 1, len(ids))
			}
		})
		s := newGradeStore()
		job := gradeCreate(t, s, gradeScope, gradePlan)
		replay, _, err := s.Create(gradeScope, gradePlan)
		gradeCheck(t, "重试派发失败", nil, err)
		gradeCheck(t, "重复派发返回的任务和第一次不同", job, replay)
		for _, change := range []struct {
			field string
			apply func(*Plan)
		}{
			{"Title", func(plan *Plan) { plan.Title = "北京住宿超标复核" }},
			{"Description", func(plan *Plan) { plan.Description = "换一个复核理由" }},
			{"Scenario", func(plan *Plan) { plan.Scenario = "slow" }},
			{"TraceID", func(plan *Plan) { plan.TraceID = "0123456789abcdef0123456789abcdef" }},
		} {
			changed := gradePlan
			change.apply(&changed)
			_, _, err = s.Create(gradeScope, changed)
			gradeCheck(t, "同一运行编号重复派发时换了 "+change.field+"，没有报告冲突", true, errors.Is(err, ErrConflict))
		}
	})
}

func TestScopeBoundary(t *testing.T) {
	gradeRun(t, func() {
		s := newGradeStore()
		original := gradeCreate(t, s, gradeScope, gradePlan)
		for _, scope := range []Scope{
			{TenantID: "t-other", SubjectID: gradeScope.SubjectID, WorkspaceID: gradeScope.WorkspaceID},
			{TenantID: gradeScope.TenantID, SubjectID: "reader-other", WorkspaceID: gradeScope.WorkspaceID},
			{TenantID: gradeScope.TenantID, SubjectID: gradeScope.SubjectID, WorkspaceID: "w-other"},
		} {
			_, err := s.Lookup(scope, gradePlan.RunID)
			gradeCheck(t, "另一归属可以查到原任务", true, errors.Is(err, ErrNotFound))
			job := gradeCreate(t, s, scope, gradePlan)
			gradeCheck(t, "另一归属的派发复用了原任务", true, job.JobID != original.JobID)
			lookedUp, err := s.Lookup(scope, gradePlan.RunID)
			gradeCheck(t, "没有查到当前归属的任务", nil, err)
			gradeCheck(t, "查询返回了其他归属的任务", job, lookedUp)
		}
	})
}

func TestProgressOrder(t *testing.T) {
	gradeRun(t, func() {
		s := newGradeStore()
		job := gradeCreate(t, s, gradeScope, gradePlan)
		gradeProgress(t, s, job, 1, "running", "")
		gradeProgress(t, s, job, 1, "retry_wait", "")
		gradeProgress(t, s, job, 2, "running", "")
		gradeProgress(t, s, job, 2, "succeeded", "ticket-3")
		events := gradeEvents(t, s, 0)
		gradeCheck(t, "入队或进度事件丢失", 5, len(events))
		for index, status := range []string{"queued", "running", "retry_wait", "running", "succeeded"} {
			gradeCheck(t, "任务事件顺序错误", status, events[index].Status)
			gradeCheck(t, "任务事件序号跳号或重复", index+1, events[index].Seq)
			gradeCheck(t, "任务事件没有保存记录时间", gradeTime().UTC().Format(time.RFC3339), events[index].OccurredAt.Format(time.RFC3339))
			if index > 0 {
				gradeCheck(t, "任务事件没有保存本次进度说明", "工作记录 "+status, events[index].Message)
			}
		}
	})
}

func TestEventAssociation(t *testing.T) {
	gradeRun(t, func() {
		s := newGradeStore()
		job := gradeCreate(t, s, gradeScope, gradePlan)
		gradeProgress(t, s, job, 1, "running", "")
		gradeProgress(t, s, job, 1, "retry_wait", "")
		gradeProgress(t, s, job, 2, "running", "")
		events := gradeEvents(t, s, 0)
		gradeCheck(t, "缺少关联事件", 4, len(events))
		attempts := []int{-1, 1, 1, 2}
		for index, event := range events {
			gradeCheck(t, "回放时关联编号变化", []string{job.RunID, job.JobID, job.ExecutionID, job.TraceID}, []string{event.RunID, event.JobID, event.ExecutionID, event.TraceID})
			actual := -1
			if event.Attempt != nil {
				actual = *event.Attempt
			}
			gradeCheck(t, "尝试号与进度来源不符", attempts[index], actual)
		}
	})
}

func TestResultReplay(t *testing.T) {
	gradeRun(t, func() {
		s := newGradeStore()
		job := gradeCreate(t, s, gradeScope, gradePlan)
		beforeWrongExecution := gradeEvents(t, s, 0)
		err := s.Record(gradeScope, job.RunID, "exec-other", 1, "succeeded", "其他执行上报结果", "ticket-other")
		gradeCheck(t, "接受了其他执行写入的进度", true, errors.Is(err, ErrConflict))
		gradeCheck(t, "拒绝错误执行时仍写入了事件", beforeWrongExecution, gradeEvents(t, s, 0))
		gradeProgress(t, s, job, 1, "running", "")
		gradeProgress(t, s, job, 1, "succeeded", "ticket-real")
		beforeLate := gradeEvents(t, s, 0)
		err = s.Record(gradeScope, job.RunID, job.ExecutionID, 2, "succeeded", "迟到结果", "ticket-other")
		gradeCheck(t, "成功后收到的迟到结果没有被拒绝", true, errors.Is(err, ErrConflict))
		replay, created, err := s.Create(gradeScope, gradePlan)
		gradeCheck(t, "重放没有读到原工单", nil, err)
		gradeCheck(t, "重放创建标记错误", false, created)
		gradeCheck(t, "重放返回了被覆盖的结果", []string{job.JobID, "succeeded", "ticket-real"}, []string{replay.JobID, replay.Status, replay.TicketID})
		found, err := s.Lookup(gradeScope, job.RunID)
		gradeCheck(t, "按运行编号找不到完成的工单", nil, err)
		gradeCheck(t, "结果查询与派发重放不一致", replay, found)
		gradeCheck(t, "迟到进度或重复派发追加了事件", beforeLate, gradeEvents(t, s, 0))
		gradeFinishRace(t)
	})
}

// 同一次尝试的几个结果同时到达，只能接受一个。
func gradeFinishRace(t *testing.T) {
	t.Helper()
	const workers = 16
	plans := gradePlans()
	gradeRounds(func() {
		s := newGradeStore()
		var jobs [len(plans)]Job
		for i, plan := range plans {
			jobs[i] = gradeCreate(t, s, gradeScope, plan)
			gradeProgress(t, s, jobs[i], 1, "running", "")
		}
		var errs [workers][len(plans)]error
		gradeRace(workers, func(worker int) {
			for i, job := range jobs {
				errs[worker][i] = s.Record(gradeScope, job.RunID, job.ExecutionID, 1, "succeeded", "同时到达的结果", fmt.Sprintf("ticket-%d", worker))
			}
		})
		for i, job := range jobs {
			accepted := []string{}
			for worker := range workers {
				if err := errs[worker][i]; err != nil {
					gradeCheck(t, "没被接受的结果应返回 ErrConflict", true, errors.Is(err, ErrConflict))
					continue
				}
				accepted = append(accepted, fmt.Sprintf("ticket-%d", worker))
			}
			gradeCheck(t, "几个结果同时到达，接受的个数不对。核对进度和写入状态要在同一次加锁里完成", 1, len(accepted))
			found, err := s.Lookup(gradeScope, job.RunID)
			gradeCheck(t, "按运行编号找不到完成的工单", nil, err)
			gradeCheck(t, "保存的工单编号不是被接受的那一个", accepted[0], found.TicketID)
			events, err := s.Events(gradeScope, job.RunID, 0)
			gradeCheck(t, "读取任务事件失败", nil, err)
			gradeCheck(t, "没被接受的结果追加了事件", 3, len(events))
		}
	})
}

func TestAttemptCheck(t *testing.T) {
	gradeRun(t, func() {
		s := newGradeStore()
		job := gradeCreate(t, s, gradeScope, gradePlan)
		// 交一条不该接受的进度，任务和事件都要保持原样
		reject := func(when string, attempt int, status, ticket string) {
			t.Helper()
			before, err := s.Lookup(gradeScope, job.RunID)
			gradeCheck(t, "查不到任务", nil, err)
			history := gradeEvents(t, s, 0)
			err = s.Record(gradeScope, job.RunID, job.ExecutionID, attempt, status, "不该接受的进度", ticket)
			gradeCheck(t, when+"没有返回 ErrConflict", true, errors.Is(err, ErrConflict))
			after, err := s.Lookup(gradeScope, job.RunID)
			gradeCheck(t, "查不到任务", nil, err)
			gradeCheck(t, when+"被拒绝，任务却变了", before, after)
			gradeCheck(t, when+"被拒绝，却追加了事件", history, gradeEvents(t, s, 0))
		}
		reject("还没开始执行就成功", 0, "succeeded", "ticket-early")
		gradeProgress(t, s, job, 1, "running", "")
		reject("同一次尝试重复开始", 1, "running", "")
		reject("成功却没带工单编号", 1, "succeeded", "")
		reject("不认识的状态", 1, "paused", "")
		reject("还没开始的第 2 次尝试成功", 2, "succeeded", "ticket-future")
		gradeProgress(t, s, job, 1, "retry_wait", "")
		reject("等待重试时，第 1 次尝试迟到的成功", 1, "succeeded", "ticket-late")
		gradeProgress(t, s, job, 2, "running", "")
		reject("第 2 次尝试执行时，第 1 次尝试迟到的开始", 1, "running", "")
		for _, status := range []string{"succeeded", "retry_wait", "dead_letter", "cancelled"} {
			reject("第 2 次尝试执行时，第 1 次尝试迟到的 "+status, 1, status, "ticket-late")
		}
		gradeProgress(t, s, job, 2, "succeeded", "ticket-current")
		found, err := s.Lookup(gradeScope, job.RunID)
		gradeCheck(t, "当前尝试成功后查不到任务", nil, err)
		gradeCheck(t, "当前尝试的结果没有保存", []string{"succeeded", "ticket-current"}, []string{found.Status, found.TicketID})
		gradeTicketOnlyOnSuccess(t)
	})
}

// 没成功的进度带了工单编号，忽略编号或者拒绝整条进度都可以，不能写进任务。
func gradeTicketOnlyOnSuccess(t *testing.T) {
	t.Helper()
	for _, status := range []string{"retry_wait", "dead_letter", "cancelled"} {
		s := newGradeStore()
		job := gradeCreate(t, s, gradeScope, gradePlan)
		gradeProgress(t, s, job, 1, "running", "")
		err := s.Record(gradeScope, job.RunID, job.ExecutionID, 1, status, "没成功却带着工单编号", "ticket-unconfirmed")
		gradeCheck(t, status+" 带了工单编号，应忽略编号或返回 ErrConflict", true, err == nil || errors.Is(err, ErrConflict))
		found, err := s.Lookup(gradeScope, job.RunID)
		gradeCheck(t, "查不到任务", nil, err)
		gradeCheck(t, "任务没有成功，"+status+" 却写入了工单编号", "", found.TicketID)
	}
}

func TestTerminalStates(t *testing.T) {
	gradeRun(t, func() {
		type step struct {
			attempt int
			status  string
		}
		for _, tc := range []struct {
			when string
			path []step
			last step
		}{
			{"用完次数进入死信后", []step{{1, "running"}, {1, "retry_wait"}, {2, "running"}}, step{2, "dead_letter"}},
			{"排队时取消后", nil, step{0, "cancelled"}},
			{"执行中取消后", []step{{1, "running"}}, step{1, "cancelled"}},
			{"等待重试时取消后", []step{{1, "running"}, {1, "retry_wait"}}, step{1, "cancelled"}},
		} {
			s := newGradeStore()
			job := gradeCreate(t, s, gradeScope, gradePlan)
			for _, done := range append(tc.path, tc.last) {
				gradeProgress(t, s, job, done.attempt, done.status, "")
			}
			before := gradeEvents(t, s, 0)
			gradeCheck(t, tc.when+"，事件条数不对", len(tc.path)+2, len(before))
			last := before[len(before)-1]
			gradeCheck(t, tc.when+"，最后一条事件的状态不对", tc.last.status, last.Status)
			gradeCheck(t, tc.when+"，尝试号应在还没开始尝试时为空", tc.last.attempt > 0, last.Attempt != nil)
			for _, late := range []step{
				{tc.last.attempt + 1, "running"}, {tc.last.attempt, "retry_wait"}, {tc.last.attempt, "succeeded"},
				{tc.last.attempt, "cancelled"}, {tc.last.attempt, "dead_letter"},
			} {
				err := s.Record(gradeScope, job.RunID, job.ExecutionID, late.attempt, late.status, "迟到的进度", "ticket-late")
				gradeCheck(t, tc.when+"，仍接受了 "+late.status, true, errors.Is(err, ErrConflict))
			}
			found, err := s.Lookup(gradeScope, job.RunID)
			gradeCheck(t, tc.when+"，查不到任务", nil, err)
			gradeCheck(t, tc.when+"，状态或工单编号被改写", []string{tc.last.status, ""}, []string{found.Status, found.TicketID})
			gradeCheck(t, tc.when+"，迟到的进度追加了事件", before, gradeEvents(t, s, 0))
		}
	})
}

func TestResumeAfter(t *testing.T) {
	gradeRun(t, func() {
		s := newGradeStore()
		job := gradeCreate(t, s, gradeScope, gradePlan)
		gradeProgress(t, s, job, 1, "running", "")
		gradeProgress(t, s, job, 1, "retry_wait", "")
		gradeProgress(t, s, job, 2, "running", "")
		all := gradeEvents(t, s, 0)
		gradeCheck(t, "完整回放丢失了事件", 4, len(all))
		gradeCheck(t, "游标包含了旧事件或漏掉了新事件", all[2:], gradeEvents(t, s, 2))
		gradeCheck(t, "游标到末尾仍返回事件", 0, len(gradeEvents(t, s, 4)))
		gradeCheck(t, "游标在末尾之后仍返回事件", 0, len(gradeEvents(t, s, 7)))
		gradeCheck(t, "重复读取改变了历史", all, gradeEvents(t, s, 0))
	})
}

func TestReplayIsolation(t *testing.T) {
	gradeRun(t, func() {
		s := newGradeStore()
		job := gradeCreate(t, s, gradeScope, gradePlan)
		gradeProgress(t, s, job, 1, "running", "")
		events := gradeEvents(t, s, 1)
		gradeCheck(t, "读取到的事件条数有误", 1, len(events))
		gradeCheck(t, "运行事件缺少尝试号", true, events[0].Attempt != nil)
		events[0].Status = "故意覆盖"
		*events[0].Attempt = 99
		again := gradeEvents(t, s, 1)
		gradeCheck(t, "回放返回值覆盖了保存的状态", "running", again[0].Status)
		gradeCheck(t, "回放返回值覆盖了保存的尝试号", 1, *again[0].Attempt)
		other := gradeScope
		other.WorkspaceID = "hidden"
		_, err := s.Events(other, gradePlan.RunID, 0)
		gradeCheck(t, "错误归属仍能找到历史", true, errors.Is(err, ErrNotFound))
		gradeReadWhileWriting(t)
	})
}

// 工作台随时会来读，读到的每一段都要是完整、连续的历史。
func gradeReadWhileWriting(t *testing.T) {
	t.Helper()
	const readers, reads, attempts = 4, 50, 50
	s := newGradeStore()
	job := gradeCreate(t, s, gradeScope, gradePlan)
	problems := make(chan string, readers)
	for range readers {
		go func() {
			for range reads {
				events, err := s.Events(gradeScope, job.RunID, 1)
				if err != nil {
					problems <- err.Error()
					return
				}
				for index, event := range events {
					if event.Seq != index+2 || event.Attempt == nil || *event.Attempt != index/2+1 {
						problems <- fmt.Sprintf("第 %d 条事件是 %+v", index+1, event)
						return
					}
				}
				if _, err := s.Lookup(gradeScope, job.RunID); err != nil {
					problems <- err.Error()
					return
				}
			}
			problems <- ""
		}()
	}
	for attempt := 1; attempt <= attempts; attempt++ {
		gradeProgress(t, s, job, attempt, "running", "")
		gradeProgress(t, s, job, attempt, "retry_wait", "")
	}
	for range readers {
		gradeCheck(t, "一边写入进度一边读取，读到了不连续的历史", "", <-problems)
	}
	gradeCheck(t, "并发读取期间丢失了进度", 1+2*attempts, len(gradeEvents(t, s, 0)))
}
