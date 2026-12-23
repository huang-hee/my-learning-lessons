use serde::Serialize;

struct Verdict {
    exceeded: u32,
}

#[derive(Serialize)]
struct PolicyCheck {
    nightly_limit: u32,
    verdict: Verdict,
}

fn main() {
    let check = PolicyCheck {
        nightly_limit: 500,
        verdict: Verdict { exceeded: 100 },
    };
    println!("{:?}", serde_json::to_string(&check));
}
