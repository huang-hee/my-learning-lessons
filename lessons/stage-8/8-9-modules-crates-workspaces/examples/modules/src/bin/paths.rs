mod policy {
    pub fn nightly_limit() -> u32 {
        rules::base()
    }

    mod rules {
        pub fn base() -> u32 {
            crate::DEFAULT_LIMIT
        }
    }
}

const DEFAULT_LIMIT: u32 = 650;

use policy::nightly_limit as limit;

fn main() {
    println!("{} {}", policy::nightly_limit(), limit());
}
