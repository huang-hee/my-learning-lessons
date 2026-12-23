// 判题用的 Node 小模块：读练习的内存计数，再冒充另一个原生模块交出自己的句柄。
use std::ffi::{CStr, c_char, c_int, c_uint, c_void};
use std::ptr::null_mut;

type Value = *mut c_void;
type Callback = unsafe extern "C" fn(Value, Value) -> Value;

#[repr(C)]
struct TypeTag {
    lower: u64,
    upper: u64,
}

unsafe extern "C" {
    fn dlopen(path: *const c_char, mode: c_int) -> *mut c_void;
    fn dlsym(library: *mut c_void, name: *const c_char) -> *mut c_void;
    fn napi_get_cb_info(
        env: Value,
        info: Value,
        argc: *mut usize,
        argv: *mut Value,
        this: *mut Value,
        data: *mut Value,
    ) -> c_uint;
    fn napi_get_value_string_utf8(
        env: Value,
        value: Value,
        buffer: *mut c_char,
        size: usize,
        length: *mut usize,
    ) -> c_uint;
    fn napi_create_double(env: Value, value: f64, out: *mut Value) -> c_uint;
    fn napi_create_external(
        env: Value,
        data: *mut c_void,
        finalize: *mut c_void,
        hint: *mut c_void,
        out: *mut Value,
    ) -> c_uint;
    fn napi_get_value_external(env: Value, value: Value, out: *mut *mut c_void) -> c_uint;
    fn napi_type_tag_object(env: Value, value: Value, tag: *const TypeTag) -> c_uint;
    fn napi_set_named_property(
        env: Value,
        object: Value,
        name: *const c_char,
        value: Value,
    ) -> c_uint;
    fn napi_create_function(
        env: Value,
        name: *const c_char,
        length: usize,
        callback: Callback,
        data: *mut c_void,
        out: *mut Value,
    ) -> c_uint;
}

/// 取出两个参数，在第一个参数指向的动态库里按名字找函数。
unsafe fn find(env: Value, info: Value, name: &CStr) -> (*mut c_void, Value) {
    unsafe {
        let (mut argc, mut argv, mut path) = (2, [null_mut(); 2], [0 as c_char; 4096]);
        napi_get_cb_info(
            env,
            info,
            &mut argc,
            argv.as_mut_ptr(),
            null_mut(),
            null_mut(),
        );
        napi_get_value_string_utf8(env, argv[0], path.as_mut_ptr(), path.len(), null_mut());
        let library = dlopen(path.as_ptr(), 1);
        let symbol = if library.is_null() {
            null_mut()
        } else {
            dlsym(library, name.as_ptr())
        };
        (symbol, argv[1])
    }
}

unsafe fn number(env: Value, value: f64) -> Value {
    let mut out = null_mut();
    unsafe { napi_create_double(env, value, &mut out) };
    out
}

/// liveBlocks(路径)：还有多少块内存没有释放。
unsafe extern "C" fn live_blocks(env: Value, info: Value) -> Value {
    unsafe {
        let (symbol, _) = find(env, info, c"mll_live_blocks");
        if symbol.is_null() {
            return number(env, -1.0);
        }
        let read: extern "C" fn() -> usize = std::mem::transmute(symbol);
        number(env, read() as f64)
    }
}

/// isFreed(路径, 句柄)：句柄指向的那块内存已经释放时是 1。
unsafe extern "C" fn is_freed(env: Value, info: Value) -> Value {
    unsafe {
        let (symbol, handle) = find(env, info, c"mll_is_freed");
        let mut data = null_mut();
        if symbol.is_null() || napi_get_value_external(env, handle, &mut data) != 0 {
            return number(env, 0.0);
        }
        let read: extern "C" fn(usize) -> bool = std::mem::transmute(symbol);
        number(env, f64::from(read(data as usize)))
    }
}

/// foreignHandle()：别的模块的句柄，标记不同，指向一块全是 0 的内存。
unsafe extern "C" fn foreign_handle(env: Value, _info: Value) -> Value {
    let tag = TypeTag { lower: 1, upper: 2 };
    let data = Box::into_raw(Box::new([0u64; 64])).cast();
    let mut out = null_mut();
    unsafe {
        napi_create_external(env, data, null_mut(), null_mut(), &mut out);
        napi_type_tag_object(env, out, &tag);
    }
    out
}

#[unsafe(no_mangle)]
unsafe extern "C" fn napi_register_module_v1(env: Value, exports: Value) -> Value {
    let functions: [(&CStr, Callback); 3] = [
        (c"liveBlocks", live_blocks),
        (c"isFreed", is_freed),
        (c"foreignHandle", foreign_handle),
    ];
    for (name, callback) in functions {
        let mut function = null_mut();
        let length = name.to_bytes().len();
        unsafe {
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
    exports
}
