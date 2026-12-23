trait PolicyStore {
    fn get(&self, id: &str) -> Option<String>;
}

struct Memory {
    text: String,
}

impl PolicyStore for Memory {
    fn get(&self, _id: &str) -> Option<String> {
        Some(self.text.clone())
    }
}

struct Folder;

impl PolicyStore for Folder {
    fn get(&self, id: &str) -> Option<String> {
        Some(format!("{id}.txt"))
    }
}

fn read_static<S: PolicyStore>(store: &S) -> Option<String> {
    store.get("travel@v2")
}

fn read_dynamic(store: &dyn PolicyStore) -> Option<String> {
    store.get("travel@v2")
}

/// 把 &dyn 拆成两个地址，只为看清它带着什么。平时不需要这样写。
fn parts(store: &dyn PolicyStore) -> [usize; 2] {
    unsafe { std::mem::transmute(store) }
}

fn main() {
    let (a, b) = (Memory { text: "500".into() }, Memory { text: "650".into() });
    println!("{:?} {:?}", read_static(&a), read_static(&Folder));
    println!("{:?} {:?}", read_dynamic(&a), read_dynamic(&Folder));

    println!("&Memory {} 字节", size_of::<&Memory>());
    println!("&dyn PolicyStore {} 字节", size_of::<&dyn PolicyStore>());
    println!(
        "Box<dyn PolicyStore> {} 字节",
        size_of::<Box<dyn PolicyStore>>()
    );

    let same = parts(&a)[0] == &raw const a as usize;
    println!("第一个指针就是 a 的地址：{same}");
    println!("a、b 用同一张表：{}", parts(&a)[1] == parts(&b)[1]);
    println!(
        "a、Folder 用同一张表：{}",
        parts(&a)[1] == parts(&Folder)[1]
    );

    let stores: Vec<Box<dyn PolicyStore>> = vec![Box::new(a), Box::new(b), Box::new(Folder)];
    for store in &stores {
        println!(
            "{:?} 占 {} 字节",
            store.get("travel@v2"),
            size_of_val(store.as_ref())
        );
    }
}
