use quote::quote;
use syn::{Data, DeriveInput, Fields};

fn main() -> syn::Result<()> {
    let source = "struct Claim { city: String, nights: u32 }";
    let input: DeriveInput = syn::parse_str(source)?;
    println!("类型名：{}", input.ident);

    let Data::Struct(data) = &input.data else {
        return Ok(());
    };
    let Fields::Named(fields) = &data.fields else {
        return Ok(());
    };
    let mut names = Vec::new();
    for field in &fields.named {
        let ident = field.ident.as_ref().expect("具名字段都有名字");
        println!("字段：{ident}");
        names.push(ident.to_string());
    }

    let name = &input.ident;
    let output = quote! {
        impl #name {
            pub fn field_names() -> &'static [&'static str] {
                &[#(#names),*]
            }
        }
    };
    println!("{output}");
    Ok(())
}
