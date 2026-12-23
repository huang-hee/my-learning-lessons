//go:build ignore

package broken

import "errors"

type FieldError struct{ Field string }

func (e *FieldError) Error() string { return e.Field + " 不合法" }

// region code
func fieldOf(err error) string {
	var field *FieldError
	if errors.As(err, field) { // 少写了 &
		return field.Field
	}
	return ""
}

// endregion code
