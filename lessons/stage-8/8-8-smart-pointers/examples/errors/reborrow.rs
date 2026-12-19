use std::cell::RefCell;

fn main() {
    let rate = RefCell::new(500);
    let reader = rate.borrow();
    println!("读借用还在：{}", rate.try_borrow_mut().is_err());
    drop(reader);
    *rate.borrow_mut() = 650;
    println!("释放读借用后：{}", rate.borrow());
}
