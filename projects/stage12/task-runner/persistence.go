package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"os"
	"path/filepath"
	"syscall"
)

const maxSnapshotBytes = 64 * 1024 * 1024

type snapshot struct {
	Version             int       `json:"version"`
	Records             []*record `json:"records"`
	CancelledDispatches []jobKey  `json:"cancelledDispatches,omitempty"`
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
	cancelledDispatches map[jobKey]struct{}
}

func readSnapshot(path string) (storedJobs, error) {
	state := storedJobs{make(map[jobKey]*record), make(map[jobKey]struct{})}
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
	}
	for _, key := range saved.CancelledDispatches {
		if state.records[key] != nil || !idPattern.MatchString(key.RunID) ||
			!idPattern.MatchString(key.Owner.WorkspaceID) || !validContextValue(key.Owner.TenantID) ||
			!validContextValue(key.Owner.SubjectID) {
			return storedJobs{}, errors.New("任务库包含无效的派发取消记录")
		}
		state.cancelledDispatches[key] = struct{}{}
	}
	return state, nil
}

func writeSnapshot(path string, state storedJobs, key jobKey, next *record) error {
	current := snapshot{Version: 1, Records: make([]*record, 0, len(state.records)+1)}
	for existingKey, item := range state.records {
		if existingKey != key {
			current.Records = append(current.Records, item)
		}
	}
	for cancelled := range state.cancelledDispatches {
		current.CancelledDispatches = append(current.CancelledDispatches, cancelled)
	}
	if next == nil {
		current.CancelledDispatches = append(current.CancelledDispatches, key)
	} else {
		current.Records = append(current.Records, next)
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
		log.Printf("任务库已写入，目录同步失败: %v", err)
	}
	return nil
}
