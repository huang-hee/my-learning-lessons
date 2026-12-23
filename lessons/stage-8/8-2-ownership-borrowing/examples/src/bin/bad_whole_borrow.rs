struct Session {
    rules: Vec<String>,
    log: Vec<String>,
}

impl Session {
    fn record(&mut self, line: &str) {
        self.log.push(line.to_string());
    }

    fn run(&mut self) {
        for rule in &self.rules {
            self.record(rule);
        }
    }
}

fn main() {
    let mut session = Session {
        rules: vec![String::from("每晚 650")],
        log: Vec::new(),
    };
    session.run();
    println!("{:?}", session.log);
}
