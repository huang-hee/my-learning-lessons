#![deny(unsafe_op_in_unsafe_fn)]

pub mod fixture;
#[cfg(feature = "node-addon")]
mod napi;
#[cfg(feature = "node-addon")]
mod node;

use fixture::POLICIES;
use std::ffi::c_char;
use std::ptr::null_mut;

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
    let key = std::str::from_utf8(bytes).map_err(|_| PolicyError::InvalidUtf8)?;
    let policy = POLICIES
        .iter()
        .find(|policy| policy.key == key)
        .ok_or(PolicyError::UnknownPolicy)?;
    Ok(policy.limit())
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

// #region label-new
/// 查到上限，返回一段以 0 结尾的文字。查不到时返回空指针。
/// 非空的结果归调用方，用完交给 policy_label_free，不能用 C 的 free。
///
/// # Safety
/// data 和 length 的要求与 lookup_raw 相同。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn policy_label_new(_data: *const u8, _length: usize) -> *mut c_char {
    null_mut()
}
// #endregion label-new

// #region label-free
/// 收回 policy_label_new 交出的文字。空指针直接忽略。
///
/// # Safety
/// label 须是 policy_label_new 返回的指针，每个只能交回一次，之后不能再读。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn policy_label_free(_label: *mut c_char) {}
// #endregion label-free
