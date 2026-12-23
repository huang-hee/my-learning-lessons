use crate::napi::*;

// SAFETY: 这个名字由 Node 约定，本动态库里只定义这一次。
#[unsafe(no_mangle)]
unsafe extern "C" fn napi_register_module_v1(_env: Env, exports: Value) -> Value {
    exports
}
