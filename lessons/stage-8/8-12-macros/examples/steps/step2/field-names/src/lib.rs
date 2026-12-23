use proc_macro::TokenStream;

/// 第 4 步：给有具名字段的结构体生成 `field_names()`，返回字段名清单。
#[proc_macro_derive(FieldNames)]
pub fn derive_field_names(_input: TokenStream) -> TokenStream {
    TokenStream::new()
}
