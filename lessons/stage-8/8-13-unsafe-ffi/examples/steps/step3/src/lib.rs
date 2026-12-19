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
    if bytes.len() > MAX_KEY_BYTES {
        return Err(PolicyError::TooLong);
    }
    let policy_id = std::str::from_utf8(bytes).map_err(|_| PolicyError::InvalidUtf8)?;
    match policy_id {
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
pub unsafe fn lookup_raw(data: *const u8, length: usize) -> Result<u32, PolicyError> {
    if length > MAX_KEY_BYTES {
        return Err(PolicyError::TooLong);
    }
    if length == 0 {
        return lookup_limit(&[]);
    }
    if data.is_null() {
        return Err(PolicyError::MissingBytes);
    }
    // SAFETY: 调用方保证字节有效、存活且不被修改。长度已受限，u8 的对齐为 1。
    let bytes = unsafe { std::slice::from_raw_parts(data, length) };
    lookup_limit(bytes)
}
// #endregion lookup-raw
