// Package fakes 演示怎样让时间和外部服务可以在测试里替换。
package fakes

import (
	"context"
	"fmt"
	"time"
)

// region quota

// Notifier 只写 Quota 用得到的方法，真实的飞书、邮件客户端自动满足它。
type Notifier interface {
	Notify(ctx context.Context, message string) error
}

// Quota 限制每天的调用次数，用完时发一次通知。
type Quota struct {
	Limit    int
	Notifier Notifier
	Now      func() time.Time // 不填时用 time.Now

	day  string
	used int
}

func (q *Quota) Take(ctx context.Context) (bool, error) {
	now := time.Now
	if q.Now != nil {
		now = q.Now
	}
	if day := now().Format(time.DateOnly); day != q.day {
		q.day, q.used = day, 0
	}
	q.used++
	if q.used == q.Limit+1 {
		if err := q.Notifier.Notify(ctx, "今天的额度用完了"); err != nil {
			return false, fmt.Errorf("发送通知：%w", err)
		}
	}
	return q.used <= q.Limit, nil
}

// endregion quota
