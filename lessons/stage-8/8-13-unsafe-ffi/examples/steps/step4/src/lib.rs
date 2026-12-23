#![deny(unsafe_op_in_unsafe_fn)]

pub mod fixture;
#[cfg(feature = "node-addon")]
mod napi;
#[cfg(feature = "node-addon")]
mod node;

use fixture::POLICIES;
use std::ffi::{CString, c_char};
use std::panic::{UnwindSafe, catch_unwind};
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

// #region catch
/// 在边界里侧接住 panic，返回 None。
pub(crate) fn catch<T>(body: impl FnOnce() -> T + UnwindSafe) -> Option<T> {
    match catch_unwind(body) {
        Ok(value) => Some(value),
        Err(payload) => {
            // panic 带着的值，析构时也可能 panic。放弃它，不再冒一次险。
            std::mem::forget(payload);
            None
        }
    }
}
// #endregion catch

// #region label-new
/// 查到上限，返回一段以 0 结尾的文字。查不到时返回空指针。
/// 非空的结果归调用方，用完交给 policy_label_free，不能用 C 的 free。
///
/// # Safety
/// data 和 length 的要求与 lookup_raw 相同。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn policy_label_new(data: *const u8, length: usize) -> *mut c_char {
    let label = catch(|| {
        // SAFETY: 本函数对调用方的要求与 lookup_raw 相同。
        let limit = unsafe { lookup_raw(data, length) }.ok()?;
        CString::new(format!("每晚 {limit} 元")).ok()
    });
    match label {
        Some(Some(label)) => label.into_raw(),
        _ => null_mut(),
    }
}
// #endregion label-new

// #region label-free
/// 收回 policy_label_new 交出的文字。空指针直接忽略。
///
/// # Safety
/// label 须是 policy_label_new 返回的指针，每个只能交回一次，之后不能再读。
#[unsafe(no_mangle)]
pub unsafe extern "C" fn policy_label_free(label: *mut c_char) {
    if !label.is_null() {
        // SAFETY: 调用方保证它来自 into_raw，还没有交回过。
        drop(unsafe { CString::from_raw(label) });
    }
}
// #endregion label-free
