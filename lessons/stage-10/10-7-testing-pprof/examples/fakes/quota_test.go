package fakes

import (
	"context"
	"testing"
	"time"
)

// region fake
type fakeNotifier struct{ messages []string }

func (f *fakeNotifier) Notify(_ context.Context, message string) error {
	f.messages = append(f.messages, message)
	return nil
}

func TestQuotaResetsNextDay(t *testing.T) {
	now := time.Date(2025, 11, 11, 23, 59, 0, 0, time.UTC)
	notifier := &fakeNotifier{}
	quota := &Quota{Limit: 1, Notifier: notifier, Now: func() time.Time { return now }}

	take := func(want bool) {
		t.Helper()
		got, err := quota.Take(context.Background())
		if err != nil {
			t.Fatalf("Take 返回了错误：%v", err)
		}
		if got != want {
			t.Errorf("%s 的 Take = %v，期望 %v", now.Format(time.DateTime), got, want)
		}
	}
	take(true)
	take(false)
	now = now.Add(2 * time.Minute) // 过了零点，不用真的等
	take(true)

	if len(notifier.messages) != 1 {
		t.Errorf("通知了 %d 次，期望 1 次", len(notifier.messages))
	}
}

// endregion fake
