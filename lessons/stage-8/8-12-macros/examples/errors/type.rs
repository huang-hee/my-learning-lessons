#[path = "../../solution/src/lib.rs"]
mod rules;
pub use rules::Policy;

fn main() {
    let _rows = policy_rows![("travel", "v2") => "650"];
}
