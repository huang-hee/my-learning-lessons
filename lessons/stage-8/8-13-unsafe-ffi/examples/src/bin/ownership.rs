struct Label(String);

impl Drop for Label {
    fn drop(&mut self) {
        println!("  释放「{}」", self.0);
    }
}

fn main() {
    println!("① 正常：离开作用域就释放");
    {
        let _label = Box::new(Label("每晚 500 元".to_owned()));
    }

    println!("② 交出去：into_raw 之后 Rust 不再管");
    let address = Box::into_raw(Box::new(Label("每晚 650 元".to_owned())));
    println!("  变量没了，内存还在：{}", !address.is_null());

    println!("③ 收回来：from_raw 重新拥有它");
    // SAFETY: address 来自 into_raw，只收回这一次。
    let label = unsafe { Box::from_raw(address) };
    println!("  又能正常使用：{}", label.0);
    drop(label);

    println!("④ 交出去却没收回：下面没有「释放」");
    let _lost = Box::into_raw(Box::new(Label("每晚 900 元".to_owned())));
}
