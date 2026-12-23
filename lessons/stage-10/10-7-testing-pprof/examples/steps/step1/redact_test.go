package redact_test

import (
	"testing"

	redact "lesson/10-7-testing-pprof"
)

// region test-redact
func TestRedact(t *testing.T) {
	tests := []struct {
		name string
		text string
		want string
	}{
		{"没有敏感内容，原样返回", "命中 12 条，耗时 38ms", "命中 12 条，耗时 38ms"},
		{"空字符串", "", ""},
		{"密钥整段换掉", "key=sk-live_9f8e7d6c5b ok", "key=[密钥] ok"},
		{"一行里有两个密钥", "旧 sk-aaaaaaaa1，新 sk-bbbbbbbb2", "旧 [密钥]，新 [密钥]"},
		{"刚好 8 位，算密钥", "sk-12345678", "[密钥]"},
		{"只有 7 位，不算", "sk-1234567", "sk-1234567"},
		{"单词里的 sk- 不算", "open task-list-overview", "open task-list-overview"},
		{"手机号留头尾", "联系人 13812345678", "联系人 138****5678"},
		{"12 位的单号不是手机号", "单号 138123456789", "单号 138123456789"},
		{"多行，保留最后的换行", "a sk-12345678\n\nb\n", "a [密钥]\n\nb\n"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := redact.Redact(tt.text); got != tt.want {
				t.Errorf("Redact(%q)\n得到 %q\n期望 %q", tt.text, got, tt.want)
			}
		})
	}
}

// endregion test-redact
