enum State {
    Running,
    AwaitingReview,
}

fn label(state: State) -> &'static str {
    match state {
        State::Running => "核对中",
    }
}

fn main() {
    println!("{}", label(State::Running));
}
