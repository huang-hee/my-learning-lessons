use lesson_12_7_edge_contracts::{handle_policy_result, EdgeConfig};
fn main() { let result = handle_policy_result(&EdgeConfig { fail_open: false, timeout: std::time::Duration::from_millis(100) }, true); println!("{result:?}"); }
