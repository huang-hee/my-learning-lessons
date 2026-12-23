package tasklog

import (
	"errors"
	"fmt"
	"reflect"
	"sync"
	"testing"
	"time"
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
		t.Fatalf("%s\n期望：%v\n实际：%v", symptom, expected, actual)
	}
}

func gradePanic(t *testing.T) {
	t.Helper()
	if caught := recover(); caught != nil {
		t.Fatalf("处理任务过程中触发了异常\n期望：返回结果或错误值\n实际：%v", caught)
	}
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
	gradeCheck(t, "进度写入失败", nil, err)
}

func gradeEvents(t *testing.T, s *Store, after int) []Event {
	t.Helper()
	events, err := s.Events(gradeScope, gradePlan.RunID, after)
	gradeCheck(t, "读取任务事件失败", nil, err)
	return events
}

func TestCreateAssociation(t *testing.T) {
	defer gradePanic(t)
	s := newGradeStore()
	job := gradeCreate(t, s, gradeScope, gradePlan)
	gradeCheck(t, "建单返回的运行归属不一致", []string{gradePlan.RunID, gradeScope.WorkspaceID, gradePlan.TraceID, "queued"}, []string{job.RunID, job.WorkspaceID, job.TraceID, job.Status})
	gradeCheck(t, "任务或执行没有自己的编号", true, job.JobID != "" && job.ExecutionID != "")
	other := gradePlan
	other.RunID = "run-new"
	otherJob := gradeCreate(t, s, gradeScope, other)
	gradeCheck(t, "两个运行拿到相同的任务或执行编号", true, otherJob.JobID != job.JobID && otherJob.ExecutionID != job.ExecutionID)
}

func TestDispatchReplay(t *testing.T) {
	defer gradePanic(t)
	s := newGradeStore()
	type result struct {
		job     Job
		created bool
		err     error
	}
	results := make([]result, 6)
	var calls sync.WaitGroup
	for index := range results {
		calls.Add(1)
		go func() {
			defer calls.Done()
			defer func() {
				if caught := recover(); caught != nil {
					results[index].err = fmt.Errorf("派发触发异常：%v", caught)
				}
			}()
			results[index].job, results[index].created, results[index].err = s.Create(gradeScope, gradePlan)
		}()
	}
	calls.Wait()
	created := 0
	for _, result := range results {
		gradeCheck(t, "重试派发失败", nil, result.err)
		gradeCheck(t, "并发重复派发返回了另一份任务", results[0].job, result.job)
		if result.created {
			created++
		}
	}
	gradeCheck(t, "一次运行被创建多次或没有创建", 1, created)
	changed := gradePlan
	changed.Description = "换一个复核理由"
	_, _, err := s.Create(gradeScope, changed)
	gradeCheck(t, "参数变化后仍沿用了原派发键", true, errors.Is(err, ErrConflict))
}

func TestScopeBoundary(t *testing.T) {
	defer gradePanic(t)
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
}

func TestProgressOrder(t *testing.T) {
	defer gradePanic(t)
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
}

func TestEventAssociation(t *testing.T) {
	defer gradePanic(t)
	s := newGradeStore()
	job := gradeCreate(t, s, gradeScope, gradePlan)
	gradeProgress(t, s, job, 1, "running", "")
	gradeProgress(t, s, job, 2, "running", "")
	events := gradeEvents(t, s, 0)
	gradeCheck(t, "缺少关联事件", 3, len(events))
	attempts := []int{-1, 1, 2}
	for index, event := range events {
		gradeCheck(t, "回放时关联编号变化", []string{job.RunID, job.JobID, job.ExecutionID, job.TraceID}, []string{event.RunID, event.JobID, event.ExecutionID, event.TraceID})
		actual := -1
		if event.Attempt != nil {
			actual = *event.Attempt
		}
		gradeCheck(t, "尝试号与进度来源不符", attempts[index], actual)
	}
}

func TestResultReplay(t *testing.T) {
	defer gradePanic(t)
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
	gradeStaleAttempt(t)
}

// 第 1 次尝试超时之后才交回成功结果，分别落在等待重试期间和第 2 次尝试执行期间。
func gradeStaleAttempt(t *testing.T) {
	t.Helper()
	s := newGradeStore()
	job := gradeCreate(t, s, gradeScope, gradePlan)
	gradeProgress(t, s, job, 1, "running", "")
	gradeProgress(t, s, job, 1, "retry_wait", "")
	rejectLate := func(when string) {
		t.Helper()
		before := gradeEvents(t, s, 0)
		err := s.Record(gradeScope, job.RunID, job.ExecutionID, 1, "succeeded", "第 1 次尝试的迟到结果", "ticket-late")
		gradeCheck(t, when+"，第 1 次尝试迟到的成功结果没有被拒绝", true, errors.Is(err, ErrConflict))
		found, err := s.Lookup(gradeScope, job.RunID)
		gradeCheck(t, "拒绝迟到结果后查不到任务", nil, err)
		gradeCheck(t, when+"，迟到结果写入了工单编号", "", found.TicketID)
		gradeCheck(t, when+"，迟到结果追加了事件", before, gradeEvents(t, s, 0))
	}
	rejectLate("等待重试时")
	gradeProgress(t, s, job, 2, "running", "")
	rejectLate("第 2 次尝试执行时")
	err := s.Record(gradeScope, job.RunID, job.ExecutionID, 1, "retry_wait", "第 1 次尝试的迟到进度", "")
	gradeCheck(t, "第 2 次尝试执行时，第 1 次尝试迟到的进度没有被拒绝", true, errors.Is(err, ErrConflict))
	gradeProgress(t, s, job, 2, "succeeded", "ticket-current")
	found, err := s.Lookup(gradeScope, job.RunID)
	gradeCheck(t, "当前尝试成功后查不到任务", nil, err)
	gradeCheck(t, "当前尝试的结果没有保存", []string{"succeeded", "ticket-current"}, []string{found.Status, found.TicketID})
}

func TestResumeAfter(t *testing.T) {
	defer gradePanic(t)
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
}

func TestReplayIsolation(t *testing.T) {
	defer gradePanic(t)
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
