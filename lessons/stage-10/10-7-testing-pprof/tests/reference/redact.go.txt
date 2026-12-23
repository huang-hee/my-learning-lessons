// Package redact 在工具输出交给模型、写进日志之前，把里面的密钥和手机号遮住。
package redact

import (
	"regexp"
	"strings"
)

// region redact

// Redact 遮住 text 里的密钥和手机号，其余内容原样保留。
//
//   - 密钥：sk- 开头，后面至少 8 位字母、数字、下划线或连字符，整段换成 [密钥]。
//   - 手机号：1 开头的 11 位数字，中间四位换成 ****。
//   - 前面紧挨着字母或数字的不算，比如 task-list-overview 里的 sk-list-overview。
func Redact(text string) string {
	var out strings.Builder
	out.Grow(len(text))
	for i, line := range strings.Split(text, "\n") {
		if i > 0 {
			out.WriteByte('\n')
		}
		out.WriteString(redactLine(line))
	}
	return out.String()
}

// endregion redact

// region redact-line
var (
	secretPattern = regexp.MustCompile(`\bsk-[A-Za-z0-9_-]{8,}`)
	phonePattern  = regexp.MustCompile(`\b(1[3-9]\d)\d{4}(\d{4})\b`)
)

func redactLine(line string) string {
	line = secretPattern.ReplaceAllString(line, "[密钥]")
	return phonePattern.ReplaceAllString(line, "$1****$2")
}

// endregion redact-line
