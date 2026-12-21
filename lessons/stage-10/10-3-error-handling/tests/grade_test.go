package lesson

import (
    "errors"
    "testing"
)

func TestWrappedMissingUserKeepsSentinel(t *testing.T) {
    _, err := FindUser(map[string]string{}, "u-1")
    if !errors.Is(err, ErrNotFound) { t.Fatalf("期望 errors.Is 识别 ErrNotFound，实际为 %v", err) }
}

func TestWrappedErrorAddsContext(t *testing.T) {
    _, err := FindUser(map[string]string{}, "u-1")
    if err == nil || err.Error() == "user not found" { t.Fatalf("期望错误包含用户 id 上下文，实际为 %v", err) }
}

func TestValidationErrorCanBeExtracted(t *testing.T) {
    _, err := ParseLimit("many")
    var validation *ValidationError
    if !errors.As(err, &validation) || validation.Field != "limit" { t.Fatalf("期望 errors.As 提取 limit，实际为 %T %v", err, err) }
}

func TestInvalidLimitKeepsSentinel(t *testing.T) {
    _, err := ParseLimit("0")
    if !errors.Is(err, ErrInvalid) { t.Fatalf("期望无效 limit 保留 ErrInvalid，实际为 %v", err) }
}

func TestSafeCallConvertsPanic(t *testing.T) {
    err := SafeCall(func() error { panic("boom") })
    if !errors.Is(err, ErrPanic) { t.Fatalf("期望 panic 转为 ErrPanic，实际为 %v", err) }
}

func TestSafeCallReturnsOrdinaryError(t *testing.T) {
    expected := errors.New("ordinary")
    if err := SafeCall(func() error { return expected }); !errors.Is(err, expected) { t.Fatalf("期望普通错误原样返回，实际为 %v", err) }
}
