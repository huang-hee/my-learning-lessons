macro_rules! nightly {
    ($library:literal => $limit:literal) => {
        ($library, $limit)
    };
    ($library:literal = $limit:literal) => {
        compile_error!("库名和限额之间用 =>，例如 nightly!(\"travel\" => 650)")
    };
}

fn main() {
    println!("{:?}", nightly!("travel" => 650));
    println!("{:?}", nightly!("travel" = 650));
}
