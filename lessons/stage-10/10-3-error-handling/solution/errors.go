package lesson

import (
	"errors"
	"fmt"
	"strconv"
)

var ErrNotFound = errors.New("user not found")
var ErrInvalid = errors.New("invalid input")
var ErrPanic = errors.New("panic recovered")

type ValidationError struct {
	Field string
	Cause error
}

func (e *ValidationError) Error() string { return fmt.Sprintf("%s: %v", e.Field, e.Cause) }
func (e *ValidationError) Unwrap() error { return e.Cause }

func FindUser(users map[string]string, id string) (string, error) {
	if id == "" {
		return "", fmt.Errorf("id: %w", ErrInvalid)
	}
	name, ok := users[id]
	if !ok {
		return "", fmt.Errorf("find user %q: %w", id, ErrNotFound)
	}
	return name, nil
}

func ParseLimit(raw string) (int, error) {
	value, err := strconv.Atoi(raw)
	if err != nil || value <= 0 {
		return 0, &ValidationError{Field: "limit", Cause: ErrInvalid}
	}
	return value, nil
}

func SafeCall(fn func() error) (err error) {
	defer func() {
		if recovered := recover(); recovered != nil {
			err = fmt.Errorf("callback failed: %w", ErrPanic)
		}
	}()
	return fn()
}
