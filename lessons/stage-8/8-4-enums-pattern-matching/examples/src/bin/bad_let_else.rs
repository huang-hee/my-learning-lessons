fn version_of(text: &str) -> u32 {
    let Some((_, version)) = text.split_once("@v") else {
        println!("没有写版本");
    };
    version.len() as u32
}

fn main() {
    println!("{}", version_of("travel"));
}
