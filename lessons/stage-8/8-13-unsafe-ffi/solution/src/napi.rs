//! Node-API 的声明，对应 Node 安装目录里 include/node/js_native_api.h 和它的类型文件。
//! 相当于一份手写的 .d.ts：只有签名，实现在 node 可执行文件里。
#![allow(dead_code)]

use std::ffi::{c_char, c_uint, c_void};

pub type Env = *mut c_void;
pub type Value = *mut c_void;
pub type CallbackInfo = *mut c_void;
pub type Status = c_uint;
pub type Callback = unsafe extern "C" fn(Env, CallbackInfo) -> Value;
pub type Finalizer = unsafe extern "C" fn(Env, *mut c_void, *mut c_void);

pub const OK: Status = 0;
pub const INVALID_ARG: Status = 1;
pub const PENDING_EXCEPTION: Status = 10;
pub const UINT8_ARRAY: c_uint = 1;
pub const EXTERNAL: c_uint = 8;

/// 两个 u64 组成的标记，字段顺序和 C 里的 napi_type_tag 一致。
#[repr(C)]
pub struct TypeTag {
    pub lower: u64,
    pub upper: u64,
}

// #region napi-basic
unsafe extern "C" {
    pub fn napi_get_cb_info(
        env: Env,
        info: CallbackInfo,
        argc: *mut usize,
        argv: *mut Value,
        this_arg: *mut Value,
        data: *mut *mut c_void,
    ) -> Status;
    pub fn napi_create_uint32(env: Env, value: u32, out: *mut Value) -> Status;
    pub fn napi_throw_error(env: Env, code: *const c_char, message: *const c_char) -> Status;
    pub fn napi_create_function(
        env: Env,
        name: *const c_char,
        length: usize,
        callback: Callback,
        data: *mut c_void,
        out: *mut Value,
    ) -> Status;
    pub fn napi_set_named_property(
        env: Env,
        object: Value,
        name: *const c_char,
        value: Value,
    ) -> Status;
}
// #endregion napi-basic

// #region napi-view
unsafe extern "C" {
    pub fn napi_get_typedarray_info(
        env: Env,
        view: Value,
        kind: *mut c_uint,
        length: *mut usize,
        data: *mut *mut c_void,
        arraybuffer: *mut Value,
        offset: *mut usize,
    ) -> Status;
    pub fn napi_is_arraybuffer(env: Env, value: Value, result: *mut bool) -> Status;
    pub fn napi_get_element(env: Env, value: Value, index: u32, out: *mut Value) -> Status;
    pub fn napi_get_value_uint32(env: Env, value: Value, out: *mut u32) -> Status;
}
// #endregion napi-view

// #region napi-owned
unsafe extern "C" {
    /// 把文字复制成一个 JS 字符串，调用后原来的内存仍归调用方。
    pub fn napi_create_string_utf8(
        env: Env,
        text: *const c_char,
        length: usize,
        out: *mut Value,
    ) -> Status;
    /// 把一个指针装进 JS 值。这个值被垃圾回收后，Node 调用 finalizer。
    pub fn napi_create_external(
        env: Env,
        data: *mut c_void,
        finalizer: Finalizer,
        hint: *mut c_void,
        out: *mut Value,
    ) -> Status;
    /// 相当于 typeof，external 有单独的一种结果。
    pub fn napi_typeof(env: Env, value: Value, kind: *mut c_uint) -> Status;
    pub fn napi_get_value_external(env: Env, value: Value, out: *mut *mut c_void) -> Status;
    pub fn napi_type_tag_object(env: Env, value: Value, tag: *const TypeTag) -> Status;
    pub fn napi_check_object_type_tag(
        env: Env,
        value: Value,
        tag: *const TypeTag,
        result: *mut bool,
    ) -> Status;
}
// #endregion napi-owned
