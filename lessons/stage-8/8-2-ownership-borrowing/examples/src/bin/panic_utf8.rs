fn main() {
    let identity = String::from("差旅/住宿");
    println!("{:?}", identity.get(..1));
    println!("{:?}", identity.get(..3));
    println!("{}", &identity[..1]);
}
