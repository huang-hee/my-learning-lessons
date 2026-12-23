//go:build ignore

package broken

import "testing"

func TestFieldOf(t *testing.T) {
	if got := fieldOf(&FieldError{Field: "limit"}); got != "limit" {
		t.Errorf("得到 %q", got)
	}
}
