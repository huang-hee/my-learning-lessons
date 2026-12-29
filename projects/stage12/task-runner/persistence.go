package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"maps"
	"os"
	"path/filepath"
	"slices"
	"syscall"
	"time"
)

const maxSnapshotBytes = 64 * 1024 * 1024

type snapshot struct {
	Version             int                 `json:"version"`
	Records             []*record           `json:"records"`
	CancelledDispatches []cancelledDispatch `json:"cancelledDispatches,omitempty"`
	EvictedRuns         []evictedRun        `json:"evictedRuns,omitempty"`
	LastTickets         map[string]int      `json:"lastTickets,omitempty"`
}

type cancelledDispatch struct {
	jobKey
	At time.Time `json:"cancelledAt"`
}

type evictedRun struct {
	jobKey
	At time.Time `json:"evictedAt"`
}

func lockSnapshot(path string) (*os.File, error) {
	lock, err := os.OpenFile(path+".lock", os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return nil, err
	}
	if err := syscall.Flock(int(lock.Fd()), syscall.LOCK_EX|syscall.LOCK_NB); err != nil {
		_ = lock.Close()
		return nil, fmt.Errorf("任务库正在使用或无法加锁: %w", err)
	}
	return lock, nil
}

type storedJobs struct {
	records             map[jobKey]*record
	cancelledDispatches map[jobKey]time.Time
	evictedRuns         map[jobKey]time.Time
	lastTickets         map[string]int
}

func (state storedJobs) clone() storedJobs {
	return storedJobs{
		maps.Clone(state.records), maps.Clone(state.cancelledDispatches), maps.Clone(state.evictedRuns),
		maps.Clone(state.lastTickets),
	}
}

func readSnapshot(path string) (storedJobs, error) {
	state := storedJobs{
		make(map[jobKey]*record), make(map[jobKey]time.Time), make(map[jobKey]time.Time), make(map[string]int),
	}
	file, err := os.Open(path)
	if errors.Is(err, os.ErrNotExist) {
		return state, nil
	}
	if err != nil {
		return storedJobs{}, err
	}
	defer file.Close()

	data, err := io.ReadAll(io.LimitReader(file, maxSnapshotBytes+1))
	if err != nil {
		return storedJobs{}, err
	}
	var saved snapshot
	if len(data) > maxSnapshotBytes || json.Unmarshal(data, &saved) != nil || saved.Version != 1 ||
		saved.Records == nil || len(saved.Records) > maxJobs {
		return storedJobs{}, errors.New("任务库格式或版本无效")
	}
	maps.Copy(state.lastTickets, saved.LastTickets)
	for _, item := range saved.Records {
		if item == nil || len(item.Job.Executions) == 0 {
			return storedJobs{}, errors.New("任务库包含无效的任务")
		}
		key := jobKey{item.Scope, item.Job.RunID}
		if state.records[key] != nil {
			return storedJobs{}, errors.New("任务库包含重复的任务")
		}
		last := item.currentExecution()
		if item.Job.Status != statusRunning && item.Lease != nil {
			return storedJobs{}, errors.New("任务库中未运行的任务仍持有租约")
		}
		if item.Job.Status == statusRunning && (item.Lease == nil || len(last.Attempts) == 0 ||
			last.Attempts[len(last.Attempts)-1].Status != attemptRunning) {
			return storedJobs{}, errors.New("运行中的任务缺少租约或尝试记录")
		}
		state.records[key] = item
		// 没有单独保存编号的任务库，从已有任务推出每个租户用到的最大编号。
		if used, ok := ticketSequence(item.TicketNumber); ok {
			state.lastTickets[key.Owner.TenantID] = max(state.lastTickets[key.Owner.TenantID], used)
		}
	}
	closedKey := func(key jobKey) bool {
		return state.records[key] == nil && idPattern.MatchString(key.RunID) &&
			idPattern.MatchString(key.Owner.WorkspaceID) && validContextValue(key.Owner.TenantID) &&
			validContextValue(key.Owner.SubjectID)
	}
	loadedAt := time.Now().UTC()
	for _, cancelled := range saved.CancelledDispatches {
		key := cancelled.jobKey
		if !closedKey(key) {
			return storedJobs{}, errors.New("任务库包含无效的派发取消记录")
		}
		if cancelled.At.IsZero() {
			cancelled.At = loadedAt
		}
		state.cancelledDispatches[key] = cancelled.At
	}
	for _, evicted := range saved.EvictedRuns {
		if !closedKey(evicted.jobKey) || evicted.At.IsZero() {
			return storedJobs{}, errors.New("任务库包含无效的已清理任务记录")
		}
		state.evictedRuns[evicted.jobKey] = evicted.At
	}
	return state, nil
}

func writeSnapshot(path string, state storedJobs) error {
	current := snapshot{
		Version: 1, Records: slices.Collect(maps.Values(state.records)), LastTickets: state.lastTickets,
	}
	if current.Records == nil {
		current.Records = []*record{}
	}
	for key, at := range state.cancelledDispatches {
		current.CancelledDispatches = append(current.CancelledDispatches, cancelledDispatch{key, at})
	}
	for key, at := range state.evictedRuns {
		current.EvictedRuns = append(current.EvictedRuns, evictedRun{key, at})
	}

	dir, err := os.Open(filepath.Dir(path))
	if err != nil {
		return err
	}
	defer dir.Close()
	file, err := os.CreateTemp(dir.Name(), ".task-runner-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	defer file.Close()
	if err := json.NewEncoder(file).Encode(current); err != nil {
		return err
	}
	info, err := file.Stat()
	if err != nil {
		return err
	}
	if info.Size() > maxSnapshotBytes {
		return errors.New("任务库超出可恢复的大小上限")
	}
	if err := file.Sync(); err != nil {
		return err
	}
	if err := file.Close(); err != nil {
		return err
	}
	if err := os.Rename(file.Name(), path); err != nil {
		return err
	}
	// 重命名已提交。同步目录失败时保留同一份内存与磁盘状态。
	if err := dir.Sync(); err != nil {
		slog.Warn("任务库已写入，目录同步失败", "reason", err.Error())
	}
	return nil
}
