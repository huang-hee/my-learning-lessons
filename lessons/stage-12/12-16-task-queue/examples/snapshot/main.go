// 任务记录放在内存里，重启就没了。写快照时先写盘还是先改内存，出错时的结果不一样。
package main

import (
	"encoding/json"
	"errors"
	"fmt"
	"os"
	"path/filepath"
)

type queue struct {
	path string
	jobs []string
}

// region commit

// submit 先把新状态写进快照，写成功了才换掉内存里的状态。
func (q *queue) submit(job string) error {
	next := append(append([]string{}, q.jobs...), job)
	if err := writeSnapshot(q.path, next); err != nil {
		return err
	}
	q.jobs = next
	return nil
}

// submitMemoryFirst 先改内存再写盘，写盘失败时内存里已经多了一条。
func (q *queue) submitMemoryFirst(job string) error {
	q.jobs = append(q.jobs, job)
	return writeSnapshot(q.path, q.jobs)
}

// endregion commit

// region write

// writeSnapshot 先写同目录的临时文件，再改名替换。读的人看到的不是旧文件就是新文件，没有写到一半的。
func writeSnapshot(path string, jobs []string) error {
	file, err := os.CreateTemp(filepath.Dir(path), ".queue-*")
	if err != nil {
		return err
	}
	defer os.Remove(file.Name())
	defer file.Close()
	if err := json.NewEncoder(file).Encode(jobs); err != nil {
		return err
	}
	if err := file.Sync(); err != nil {
		return err
	}
	if err := file.Close(); err != nil {
		return err
	}
	return os.Rename(file.Name(), path)
}

// endregion write

func open(path string) (*queue, error) {
	q := &queue{path: path}
	data, err := os.ReadFile(path)
	if errors.Is(err, os.ErrNotExist) {
		return q, nil
	}
	if err != nil {
		return nil, err
	}
	return q, json.Unmarshal(data, &q.jobs)
}

func run(dir string) error {
	path := filepath.Join(dir, "queue.json")
	q, err := open(path)
	if err != nil {
		return err
	}
	if err := q.submit("上海住宿超标复核"); err != nil {
		return err
	}
	restarted, err := open(path)
	if err != nil {
		return err
	}
	fmt.Println("重启后读回：", restarted.jobs)

	// 目录不存在，相当于磁盘写不进去
	q.path = filepath.Join(dir, "missing", "queue.json")
	err = q.submit("北京交通费复核")
	fmt.Printf("先写盘：报错 %t，内存里 %d 条\n", err != nil, len(q.jobs))
	err = q.submitMemoryFirst("北京交通费复核")
	fmt.Printf("先改内存：报错 %t，内存里 %d 条\n", err != nil, len(q.jobs))
	return nil
}

func main() {
	dir, err := os.MkdirTemp("", "queue-snapshot-")
	if err == nil {
		defer os.RemoveAll(dir)
		err = run(dir)
	}
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
	}
}
