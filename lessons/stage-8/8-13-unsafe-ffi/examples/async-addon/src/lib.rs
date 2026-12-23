//! 两个小场景：返回一个 JS 对象，把计算放到工作线程并返回 Promise。
//! 为了看清主线，这里省略了参数检查。出错时返回 undefined。
use std::ffi::{CStr, c_char, c_uint, c_void};
use std::ptr::null_mut;

type Env = *mut c_void;
type Value = *mut c_void;
type Callback = unsafe extern "C" fn(Env, Value) -> Value;

unsafe extern "C" {
    fn napi_create_object(env: Env, out: *mut Value) -> c_uint;
    fn napi_create_uint32(env: Env, value: u32, out: *mut Value) -> c_uint;
    fn napi_create_string_utf8(
        env: Env,
        text: *const c_char,
        length: usize,
        out: *mut Value,
    ) -> c_uint;
    fn napi_set_named_property(
        env: Env,
        object: Value,
        name: *const c_char,
        value: Value,
    ) -> c_uint;
    fn napi_create_function(
        env: Env,
        name: *const c_char,
        length: usize,
        callback: Callback,
        data: *mut c_void,
        out: *mut Value,
    ) -> c_uint;
    fn napi_create_promise(env: Env, deferred: *mut *mut c_void, promise: *mut Value) -> c_uint;
    fn napi_resolve_deferred(env: Env, deferred: *mut c_void, value: Value) -> c_uint;
    fn napi_create_async_work(
        env: Env,
        resource: Value,
        name: Value,
        execute: unsafe extern "C" fn(Env, *mut c_void),
        complete: unsafe extern "C" fn(Env, c_uint, *mut c_void),
        data: *mut c_void,
        out: *mut *mut c_void,
    ) -> c_uint;
    fn napi_queue_async_work(env: Env, work: *mut c_void) -> c_uint;
    fn napi_delete_async_work(env: Env, work: *mut c_void) -> c_uint;
}

/// 模拟一段纯计算：数出 200 万以内的素数。
fn count_primes() -> u32 {
    let is_prime = |n: &u32| {
        (2..)
            .take_while(|d| d * d <= *n)
            .all(|d| !n.is_multiple_of(d))
    };
    (2..2_000_000).filter(is_prime).count() as u32
}

unsafe fn number(env: Env, value: u32) -> Value {
    let mut out = null_mut();
    // SAFETY: env 由 Node 提供，out 可写。
    unsafe { napi_create_uint32(env, value, &mut out) };
    out
}

unsafe extern "C" fn describe(env: Env, _info: Value) -> Value {
    let label = String::from("每晚 650 元");
    let (mut object, mut text) = (null_mut(), null_mut());
    // SAFETY: env 由 Node 提供。文字在调用期间活着，Node 会复制一份。
    unsafe {
        napi_create_object(env, &mut object);
        napi_create_string_utf8(env, label.as_ptr().cast(), label.len(), &mut text);
        napi_set_named_property(env, object, c"label".as_ptr(), text);
        napi_set_named_property(env, object, c"limit".as_ptr(), number(env, 650));
    }
    object
}

unsafe extern "C" fn count_sync(env: Env, _info: Value) -> Value {
    // SAFETY: env 由 Node 提供。
    unsafe { number(env, count_primes()) }
}

struct Job {
    deferred: *mut c_void,
    work: *mut c_void,
    result: u32,
}

unsafe extern "C" fn count_async(env: Env, _info: Value) -> Value {
    let (mut promise, mut name) = (null_mut(), null_mut());
    let job = Box::into_raw(Box::new(Job {
        deferred: null_mut(),
        work: null_mut(),
        result: 0,
    }));
    // SAFETY: job 从这里起归任务所有，finish 收回它。
    unsafe {
        napi_create_promise(env, &raw mut (*job).deferred, &mut promise);
        napi_create_string_utf8(env, c"count".as_ptr(), 5, &mut name);
        napi_create_async_work(
            env,
            null_mut(),
            name,
            execute,
            finish,
            job.cast(),
            &raw mut (*job).work,
        );
        napi_queue_async_work(env, (*job).work);
    }
    promise
}

/// 在工作线程运行。这里不能碰任何 JS 值。
unsafe extern "C" fn execute(_env: Env, data: *mut c_void) {
    // SAFETY: 排队之后只有这条线程在用 job，直到 finish 开始。
    unsafe { (*data.cast::<Job>()).result = count_primes() };
}

/// 回到 JS 线程运行，兑现 Promise，收回 job。
unsafe extern "C" fn finish(env: Env, _status: c_uint, data: *mut c_void) {
    // SAFETY: data 来自 count_async 的 into_raw，只收回这一次。
    unsafe {
        let job = Box::from_raw(data.cast::<Job>());
        napi_resolve_deferred(env, job.deferred, number(env, job.result));
        napi_delete_async_work(env, job.work);
    }
}

unsafe fn export(env: Env, exports: Value, name: &CStr, callback: Callback) {
    let mut function = null_mut();
    // SAFETY: 参数都由注册函数提供，name 以 0 结尾。
    unsafe {
        let length = name.to_bytes().len();
        napi_create_function(
            env,
            name.as_ptr(),
            length,
            callback,
            null_mut(),
            &mut function,
        );
        napi_set_named_property(env, exports, name.as_ptr(), function);
    }
}

// SAFETY: 这个名字由 Node 约定，本动态库里只定义这一次。
#[unsafe(no_mangle)]
unsafe extern "C" fn napi_register_module_v1(env: Env, exports: Value) -> Value {
    // SAFETY: 两个句柄由 Node 提供。
    unsafe {
        export(env, exports, c"describe", describe);
        export(env, exports, c"countSync", count_sync);
        export(env, exports, c"countAsync", count_async);
    }
    exports
}
