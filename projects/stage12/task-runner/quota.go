package main

import (
	"cmp"
	"fmt"
	"maps"
	"strconv"
	"strings"
	"time"
)

const (
	maxJobs           = 512
	maxTenantJobs     = 128
	maxOutstanding    = 64
	maxTenantQueue    = 24
	maxSubjectQueue   = 12
	maxScopeQueue     = 8
	reservedPerTenant = 2
	// 取消派发后只需拦住仍在传输中的那次请求。
	cancelledDispatchTTL = time.Hour
	// 要覆盖 BFF 最晚一次重放派发，与 bff/src/tasks.ts 的 maxDispatchAgeMs 相同。
	evictedRunTTL      = 7 * 24 * time.Hour
	maxTenantEvicted   = 4096
	ticketNumberPrefix = "WO-"
	firstTicketNumber  = 1001
)

func (r *record) finished() bool {
	switch r.Job.Status {
	case statusQueued, statusRunning, statusRetryWait:
		return false
	default:
		return true
	}
}

// checkQueue 按工作区、用户、租户、全局的顺序检查未完成任务数。
// 换工作区绕不过用户和租户的上限。全局排满时，每个租户仍有少量保底名额。
func (s *store) checkQueue(owner scope) error {
	var total, tenant, subject, workspace int
	for key, r := range s.records {
		if r.finished() {
			continue
		}
		total++
		if key.Owner.TenantID != owner.TenantID {
			continue
		}
		tenant++
		if key.Owner.SubjectID != owner.SubjectID {
			continue
		}
		subject++
		if key.Owner.WorkspaceID == owner.WorkspaceID {
			workspace++
		}
	}
	switch {
	case workspace >= maxScopeQueue:
		return fmt.Errorf("当前工作区%w", errQueueFull)
	case subject >= maxSubjectQueue:
		return fmt.Errorf("当前用户%w", errQueueFull)
	case tenant >= maxTenantQueue:
		return fmt.Errorf("当前租户%w", errQueueFull)
	case total >= maxOutstanding && tenant >= reservedPerTenant:
		return fmt.Errorf("全部租户%w", errQueueFull)
	}
	return nil
}

// makeRoom 为租户的新任务腾出历史名额，只清理已结束的任务。
// 租户满时清理自己的记录，全局满时从记录最多的租户清理。
func (state *storedJobs) makeRoom(tenant string, now time.Time) error {
	counts := make(map[string]int)
	for key := range state.records {
		counts[key.Owner.TenantID]++
	}
	if counts[tenant] < maxTenantJobs {
		if len(state.records) < maxJobs {
			return nil
		}
		tenant = ""
	}

	evicted := make(map[string]int)
	for key := range state.evictedRuns {
		evicted[key.Owner.TenantID]++
	}
	var oldest *record
	var oldestKey jobKey
	for key, r := range state.records {
		if !r.finished() || (tenant != "" && key.Owner.TenantID != tenant) ||
			evicted[key.Owner.TenantID] >= maxTenantEvicted {
			continue
		}
		if oldest == nil || compareForRemoval(r, oldest, counts) < 0 {
			oldest, oldestKey = r, key
		}
	}
	if oldest == nil {
		return errHistoryFull
	}
	delete(state.records, oldestKey)
	// 清理后迟到的派发重放不能再建一张工单。
	state.evictedRuns[oldestKey] = now
	return nil
}

func compareForRemoval(a, b *record, counts map[string]int) int {
	return cmp.Or(
		cmp.Compare(counts[b.Scope.TenantID], counts[a.Scope.TenantID]),
		// 死信还可以手动重新执行，留到最后。
		compareBool(a.Job.Status == statusDeadLetter, b.Job.Status == statusDeadLetter),
		a.Job.UpdatedAt.Compare(b.Job.UpdatedAt),
		cmp.Compare(a.Job.ID, b.Job.ID),
	)
}

func compareBool(a, b bool) int {
	switch {
	case a == b:
		return 0
	case b:
		return -1
	default:
		return 1
	}
}

// dispatchClosed 报告此派发是否已取消，或者任务做完后记录已被清理。
func (state *storedJobs) dispatchClosed(key jobKey) bool {
	_, cancelled := state.cancelledDispatches[key]
	_, evicted := state.evictedRuns[key]
	return cancelled || evicted
}

func (state *storedJobs) dropExpiredDispatches(now time.Time) {
	maps.DeleteFunc(state.cancelledDispatches, func(_ jobKey, at time.Time) bool {
		return now.Sub(at) >= cancelledDispatchTTL
	})
	maps.DeleteFunc(state.evictedRuns, func(_ jobKey, at time.Time) bool {
		return now.Sub(at) >= evictedRunTTL
	})
}

// usage 汇总一个租户或用户正在执行的任务数和最近一次开始执行的时间。
type usage struct {
	running    int
	lastServed time.Time
}

func (u *usage) add(r *record) {
	if r.Job.Status == statusRunning {
		u.running++
	}
	if at := r.lastStarted(); at.After(u.lastServed) {
		u.lastServed = at
	}
}

func (u *usage) compare(other *usage) int {
	return cmp.Or(cmp.Compare(u.running, other.running), u.lastServed.Compare(other.lastServed))
}

func (r *record) lastStarted() time.Time {
	for i := len(r.Job.Executions) - 1; i >= 0; i-- {
		if attempts := r.Job.Executions[i].Attempts; len(attempts) > 0 {
			return attempts[len(attempts)-1].StartedAt
		}
	}
	return time.Time{}
}

type subjectKey struct{ tenant, subject string }

// nextReady 先在租户之间轮换，再在租户内的用户之间轮换：
// 正在执行的任务少的优先，其次是更久没有被执行的，最后按就绪时间。
func (s *store) nextReady(now time.Time) (jobKey, *record) {
	tenants, subjects := make(map[string]*usage), make(map[subjectKey]*usage)
	for key, r := range s.records {
		subject := subjectKey{key.Owner.TenantID, key.Owner.SubjectID}
		if tenants[subject.tenant] == nil {
			tenants[subject.tenant] = &usage{}
		}
		if subjects[subject] == nil {
			subjects[subject] = &usage{}
		}
		tenants[subject.tenant].add(r)
		subjects[subject].add(r)
	}

	var selected *record
	var selectedKey jobKey
	for key, r := range s.records {
		if (r.Job.Status != statusQueued && r.Job.Status != statusRetryWait) || r.ReadyAt.After(now) {
			continue
		}
		if selected != nil {
			a, b := key.Owner, selectedKey.Owner
			order := cmp.Or(
				tenants[a.TenantID].compare(tenants[b.TenantID]),
				subjects[subjectKey{a.TenantID, a.SubjectID}].compare(subjects[subjectKey{b.TenantID, b.SubjectID}]),
				r.ReadyAt.Compare(selected.ReadyAt),
				cmp.Compare(r.Job.ID, selected.Job.ID),
			)
			if order >= 0 {
				continue
			}
		}
		selected, selectedKey = r, key
	}
	return selectedKey, selected
}

func ticketSequence(number string) (int, bool) {
	digits, found := strings.CutPrefix(number, ticketNumberPrefix)
	sequence, err := strconv.Atoi(digits)
	return sequence, found && err == nil
}

// nextTicketNumber 在租户内连续编号，清理历史后也不重复使用。
func (state *storedJobs) nextTicketNumber(tenant string) string {
	sequence := max(state.lastTickets[tenant]+1, firstTicketNumber)
	state.lastTickets[tenant] = sequence
	return ticketNumberPrefix + strconv.Itoa(sequence)
}
