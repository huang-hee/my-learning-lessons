enum State {
    Rejected { reason: String },
}

fn main() {
    let state = State::Rejected {
        reason: String::from("请复核最新版本"),
    };
    let State::Rejected { reason } = state;
    println!("{reason}");
    let State::Rejected { reason } = &state;
    println!("{reason}");
}
