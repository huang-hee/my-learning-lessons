struct Log {
    lines: Vec<String>,
}

impl Log {
    fn record(&mut self, line: &str) {
        self.lines.push(line.to_string());
    }
}

struct Session {
    rules: Vec<String>,
    log: Log,
}

impl Session {
    fn run(&mut self) {
        for rule in &self.rules {
            self.log.record(rule);
        }
    }
}

fn main() {
    let mut session = Session {
        rules: vec![String::from("每晚 650")],
        log: Log { lines: Vec::new() },
    };
    session.run();
    println!("{:?}", session.log.lines);

    let mut limits = [500, 650, 700];
    let (left, right) = limits.split_at_mut(1);
    left[0] += right[0];
    println!("{limits:?}");
}
