package notes

import (
	"fmt"
	"strconv"
)

// region field-error
// FieldError 说明是哪个参数出了问题，Err 是具体原因。
type FieldError struct {
	Field string
	Err   error
}

func (e *FieldError) Error() string {
	return fmt.Sprintf("%s：%v", e.Field, e.Err)
}

func (e *FieldError) Unwrap() error {
	return e.Err
}

// endregion field-error

// region parse-limit
// ParseLimit 解析一次最多返回几条，允许 1 到 100。
// 不合法时返回 *FieldError，里面包着 ErrInvalid。
func ParseLimit(raw string) (int, error) {
	limit, err := strconv.Atoi(raw)
	if err != nil || limit < 1 || limit > 100 {
		return 0, &FieldError{
			Field: "limit",
			Err:   fmt.Errorf("%w：%q，要写 1 到 100 的整数", ErrInvalid, raw),
		}
	}
	return limit, nil
}

// endregion parse-limit
