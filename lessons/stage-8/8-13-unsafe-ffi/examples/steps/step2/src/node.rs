use crate::{MAX_KEY_BYTES, PolicyError, lookup_raw};
use std::ffi::{CStr, c_char, c_uint, c_void};
use std::panic::catch_unwind;
use std::ptr::null_mut;

type Env = *mut c_void;
type Value = *mut c_void;
type CallbackInfo = *mut c_void;
type Callback = unsafe extern "C" fn(Env, CallbackInfo) -> Value;
type Status = c_uint;

const OK: Status = 0;
const INVALID_ARG: Status = 1;
const PENDING_EXCEPTION: Status = 10;
const UINT8_ARRAY: c_uint = 1;

// 对应 Node 安装目录 include/node/js_native_api{,_types}.h 的声明。
unsafe extern "C" {
    fn napi_get_cb_info(
        env: Env,
        info: CallbackInfo,
        argc: *mut usize,
        argv: *mut Value,
        this_arg: *mut Value,
        data: *mut *mut c_void,
    ) -> Status;
    fn napi_get_typedarray_info(
        env: Env,
        view: Value,
        kind: *mut c_uint,
        length: *mut usize,
        data: *mut *mut c_void,
        arraybuffer: *mut Value,
        offset: *mut usize,
    ) -> Status;
    fn napi_is_arraybuffer(env: Env, value: Value, result: *mut bool) -> Status;
    fn napi_get_element(env: Env, value: Value, index: u32, out: *mut Value) -> Status;
    fn napi_get_value_uint32(env: Env, value: Value, out: *mut u32) -> Status;
    fn napi_create_uint32(env: Env, value: u32, out: *mut Value) -> Status;
    fn napi_throw_error(env: Env, code: *const c_char, message: *const c_char) -> Status;
    fn napi_create_function(
        env: Env,
        name: *const c_char,
        length: usize,
        callback: Callback,
        data: *mut c_void,
        out: *mut Value,
    ) -> Status;
    fn napi_set_named_property(
        env: Env,
        object: Value,
        name: *const c_char,
        value: Value,
    ) -> Status;
}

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

fn error_details(error: AddonError) -> (&'static CStr, &'static CStr) {
    match error {
        AddonError::BadArgument => (c"ERR_POLICY_ARGUMENT", c"需要一个非共享 Uint8Array"),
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

unsafe fn throw(env: Env, error: AddonError) -> Value {
    if !matches!(error, AddonError::Status(PENDING_EXCEPTION)) {
        let (code, message) = error_details(error);
        // SAFETY: env 来自 Node，两个 C 字符串有静态存储期且以零结尾。
        unsafe { napi_throw_error(env, code.as_ptr(), message.as_ptr()) };
    }
    null_mut()
}

// #region node-callback
unsafe extern "C" fn lookup(env: Env, info: CallbackInfo) -> Value {
    // SAFETY: 两个句柄由 Node 提供，只在当前同步回调内使用。
    let result = catch_unwind(|| unsafe { query_view(env, read_argument(env, info)?) });
    let limit = match result {
        Ok(Ok(limit)) => limit,
        Ok(Err(error)) => return unsafe { throw(env, error) },
        Err(payload) => {
            // panic 负载的析构也可能 panic。这里放弃它，避免再次展开。
            std::mem::forget(payload);
            return unsafe { throw(env, AddonError::Panic) };
        }
    };
    let mut number = null_mut();
    // SAFETY: env 仍有效，out 指向可写的局部变量。
    match check(unsafe { napi_create_uint32(env, limit, &mut number) }) {
        Ok(()) => number,
        Err(error) => unsafe { throw(env, error) },
    }
}
// #endregion node-callback

// #region node-register
// SAFETY: 加载器按这个约定名称查找当前动态库内唯一的 C ABI 入口。
#[unsafe(no_mangle)]
unsafe extern "C" fn napi_register_module_v1(env: Env, exports: Value) -> Value {
    let name = c"lookupLimit";
    let mut function = null_mut();
    // SAFETY: Node 提供有效的 env 和 exports。name、回调和输出位置符合声明。
    let result = unsafe {
        check(napi_create_function(
            env,
            name.as_ptr(),
            name.to_bytes().len(),
            lookup,
            null_mut(),
            &mut function,
        ))
        .and_then(|()| {
            check(napi_set_named_property(
                env,
                exports,
                name.as_ptr(),
                function,
            ))
        })
    };
    match result {
        Ok(()) => exports,
        Err(error) => unsafe { throw(env, error) },
    }
}
// #endregion node-register
