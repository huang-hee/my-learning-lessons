use crate::napi::*;
use crate::{MAX_KEY_BYTES, PolicyError, catch, lookup_raw};
use std::ffi::CStr;
use std::panic::UnwindSafe;
use std::ptr::null_mut;

// #region errors
enum AddonError {
    Status(Status),
    BadArgument,
    Policy(PolicyError),
    Panic,
}

fn check(status: Status) -> Result<(), AddonError> {
    if status == OK {
        Ok(())
    } else {
        Err(AddonError::Status(status))
    }
}
// #endregion errors

// #region read-argument
unsafe fn read_argument(env: Env, info: CallbackInfo) -> Result<Value, AddonError> {
    let mut argv = [null_mut(); 2];
    let mut argc = argv.len();
    // SAFETY: Node 提供有效的 env 和 info。argc 初值就是 argv 的容量。
    check(unsafe {
        napi_get_cb_info(
            env,
            info,
            &mut argc,
            argv.as_mut_ptr(),
            null_mut(),
            null_mut(),
        )
    })?;
    if argc != 1 {
        return Err(AddonError::BadArgument);
    }
    Ok(argv[0])
}
// #endregion read-argument

// #region node-view
unsafe fn view_length(env: Env, view: Value) -> Result<usize, AddonError> {
    let (mut kind, mut length) = (0, 0);
    let mut backing = null_mut();
    // SAFETY: view 来自当前回调。这里只取视图元数据和有效的底层缓冲区句柄。
    let status = unsafe {
        napi_get_typedarray_info(
            env,
            view,
            &mut kind,
            &mut length,
            null_mut(),
            &mut backing,
            null_mut(),
        )
    };
    if status == INVALID_ARG {
        return Err(AddonError::BadArgument);
    }
    check(status)?;
    let mut ordinary_buffer = false;
    // SAFETY: backing 来自上面成功的 Node-API 调用，在本次回调内有效。
    check(unsafe { napi_is_arraybuffer(env, backing, &mut ordinary_buffer) })?;
    if kind != UINT8_ARRAY || !ordinary_buffer {
        return Err(AddonError::BadArgument);
    }
    Ok(length)
}
// #endregion node-view

// #region node-copy
unsafe fn query_view(env: Env, view: Value) -> Result<u32, AddonError> {
    // SAFETY: 两个句柄都来自本次 Node 回调。
    let length = unsafe { view_length(env, view) }?;
    let mut owned = [0; MAX_KEY_BYTES];
    let bytes = owned
        .get_mut(..length)
        .ok_or(AddonError::Policy(PolicyError::TooLong))?;
    for (index, byte) in bytes.iter_mut().enumerate() {
        let mut element = null_mut();
        let mut number = 0;
        // SAFETY: 已确认是 Uint8Array。索引小于视图长度且最多为 63。
        // 两个输出参数均指向可写的局部变量。只有成功后才用结果。
        unsafe {
            check(napi_get_element(env, view, index as u32, &mut element))?;
            check(napi_get_value_uint32(env, element, &mut number))?;
        }
        *byte = number as u8;
    }
    // SAFETY: 地址和长度来自本函数已填好的 Rust 切片，借用期间不修改或释放。
    unsafe { lookup_raw(bytes.as_ptr(), bytes.len()) }.map_err(AddonError::Policy)
}
// #endregion node-copy

// #region error-details
fn error_details(error: &AddonError) -> (&'static CStr, &'static CStr) {
    match error {
        AddonError::BadArgument => (c"ERR_POLICY_ARGUMENT", c"参数的个数或类型不对"),
        AddonError::Policy(PolicyError::TooLong) => (c"ERR_POLICY_TOO_LONG", c"制度键超过长度上限"),
        AddonError::Policy(PolicyError::InvalidUtf8) => {
            (c"ERR_POLICY_UTF8", c"制度键不是合法 UTF-8")
        }
        AddonError::Policy(PolicyError::UnknownPolicy) => (c"ERR_POLICY_UNKNOWN", c"找不到该制度"),
        AddonError::Policy(PolicyError::MissingBytes) => {
            (c"ERR_POLICY_POINTER", c"制度键没有可读字节")
        }
        AddonError::Status(_) | AddonError::Panic => (c"ERR_POLICY_NATIVE", c"原生模块调用失败"),
    }
}
// #endregion error-details

// #region respond
/// 每个回调都从这里回到 Node：成功返回 JS 值，失败和 panic 变成 JS 异常。
unsafe fn respond(
    env: Env,
    body: impl FnOnce() -> Result<Value, AddonError> + UnwindSafe,
) -> Value {
    let error = match catch(body) {
        Some(Ok(value)) => return value,
        Some(Err(error)) => error,
        None => AddonError::Panic,
    };
    // Node-API 自己已经抛出过异常时，不再盖上一个新的。
    if !matches!(error, AddonError::Status(PENDING_EXCEPTION)) {
        let (code, message) = error_details(&error);
        // SAFETY: env 来自 Node，两个 C 字符串是静态的，以 0 结尾。
        unsafe { napi_throw_error(env, code.as_ptr(), message.as_ptr()) };
    }
    null_mut()
}
// #endregion respond

// #region lookup-callback
unsafe extern "C" fn lookup(env: Env, info: CallbackInfo) -> Value {
    let body = || {
        // SAFETY: 两个句柄由 Node 提供，只在当前同步回调内使用。
        let limit = unsafe { query_view(env, read_argument(env, info)?) }?;
        let mut number = null_mut();
        // SAFETY: env 仍有效，number 是可写的局部变量。
        check(unsafe { napi_create_uint32(env, limit, &mut number) })?;
        Ok(number)
    };
    // SAFETY: env 来自本次回调。
    unsafe { respond(env, body) }
}
// #endregion lookup-callback

// #region node-register
unsafe fn export(
    env: Env,
    exports: Value,
    name: &CStr,
    callback: Callback,
) -> Result<(), AddonError> {
    let length = name.to_bytes().len();
    let mut function = null_mut();
    // SAFETY: env 和 exports 来自 Node，name 以 0 结尾，function 可写。
    unsafe {
        check(napi_create_function(
            env,
            name.as_ptr(),
            length,
            callback,
            null_mut(),
            &mut function,
        ))?;
        check(napi_set_named_property(
            env,
            exports,
            name.as_ptr(),
            function,
        ))
    }
}
// #endregion node-register

// #region node-module
// SAFETY: 这个名字由 Node 约定，本动态库里只定义这一次。
#[unsafe(no_mangle)]
unsafe extern "C" fn napi_register_module_v1(env: Env, exports: Value) -> Value {
    let body = || {
        // SAFETY: env 和 exports 由 Node 提供，回调的签名符合 Callback。
        unsafe {
            export(env, exports, c"lookupLimit", lookup)?;
        }
        Ok(exports)
    };
    // SAFETY: env 由 Node 提供。
    unsafe { respond(env, body) }
}
// #endregion node-module
