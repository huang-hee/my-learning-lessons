fn main() {
    let mut versions = vec![String::from("v2"), String::from("v1")];

    println!("{}", versions.len());
    versions.sort();
    println!("{versions:?}");

    println!("{}", Vec::len(&versions));
    Vec::push(&mut versions, String::from("v3"));

    for version in versions.iter() {
        println!("看一眼 {version}");
    }
    for version in versions.into_iter() {
        println!("拿走 {version}");
    }
}
