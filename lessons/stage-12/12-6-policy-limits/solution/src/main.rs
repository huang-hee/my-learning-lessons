use lesson_12_6_policy_limits::PolicySidecar;
fn main() { let decision = PolicySidecar::new(2).check("POST", "/v1/actions", "operator", 20); println!("{decision:?}"); }
