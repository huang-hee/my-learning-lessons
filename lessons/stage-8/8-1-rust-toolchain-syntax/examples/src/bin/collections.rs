fn main() {
    let claim: (&str, u32) = ("v2", 1_100);
    println!("元组：{} {}", claim.0, claim.1);
    let (version, amount) = claim;
    println!("解构：{version} {amount}");

    let limits: [u32; 3] = [500, 650, 700];
    println!("数组：第一个 {}，共 {} 个", limits[0], limits.len());

    let mut amounts: Vec<u32> = Vec::new();
    amounts.push(300);
    amounts.push(800);
    println!("Vec：{amounts:?}，最后一个 {}", amounts[amounts.len() - 1]);
    let weekend = vec![400, 420, 380];
    println!("vec! 宏：{weekend:?}");

    let first_two: &[u32] = &limits[..2];
    println!("切片：{first_two:?}");

    println!("get(1)：{:?}", amounts.get(1));
    println!("get(9)：{:?}", amounts.get(9));
}
