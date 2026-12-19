#![deny(unsafe_op_in_unsafe_fn)]

#[cfg(feature = "node-addon")]
mod node;

pub const MAX_KEY_BYTES: usize = 64;

#[derive(Debug, PartialEq, Eq)]
pub enum PolicyError {
    TooLong,
    InvalidUtf8,
    UnknownPolicy,
    MissingBytes,
}

// #region lookup-limit
pub fn lookup_limit(bytes: &[u8]) -> Result<u32, PolicyError> {
    let Ok(key) = std::str::from_utf8(bytes) else {
        return Err(PolicyError::UnknownPolicy);
    };
    match key {
        "travel/expense-policy@v1" => Ok(500),
        "travel/expense-policy@v2" => Ok(650),
        "finance/expense-policy@v2" => Ok(900),
        _ => Err(PolicyError::UnknownPolicy),
    }
}
// #endregion lookup-limit

// #region lookup-raw
/// 在一次调用内借用外部字节，返回独立的整数或错误。
///
/// # Safety
/// 若指针非空且长度在 1..=MAX_KEY_BYTES，指针须指向同一分配内的
/// length 个可读、已初始化的字节。调用期间内存必须存活且不被修改。
pub unsafe fn lookup_raw(_data: *const u8, _length: usize) -> Result<u32, PolicyError> {
    Err(PolicyError::UnknownPolicy)
}
// #endregion lookup-raw
