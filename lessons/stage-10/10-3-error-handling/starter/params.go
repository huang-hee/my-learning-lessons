package notes

// FieldError 说明是哪个参数出了问题，Err 是具体原因。
type FieldError struct {
	Field string
	Err   error
}

// TODO 第 1 步：错误消息里要有字段名和具体原因。
func (e *FieldError) Error() string {
	return "参数有问题"
}

// TODO 第 1 步：交出具体原因，errors.Is 才能继续往里找。
func (e *FieldError) Unwrap() error {
	return nil
}

// ParseLimit 解析一次最多返回几条，允许 1 到 100。
// 不合法时返回 *FieldError，里面包着 ErrInvalid。
func ParseLimit(raw string) (int, error) {
	// TODO 第 1 步
	return 0, nil
}
