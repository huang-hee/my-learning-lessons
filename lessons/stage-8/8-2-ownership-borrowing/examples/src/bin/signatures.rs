#[derive(Debug)]
struct Archive {
    saved: Vec<String>,
}

impl Archive {
    fn contains(&self, identity: &str) -> bool {
        self.saved.iter().any(|saved| saved == identity)
    }

    fn save(&mut self, identity: String) {
        self.saved.push(identity);
    }
}

fn normalize(identity: &mut String) {
    identity.make_ascii_lowercase();
}

fn main() {
    let mut archive = Archive { saved: Vec::new() };
    let mut identity = String::from("Travel/Expense-Policy");

    normalize(&mut identity);
    println!("已有：{}", archive.contains(&identity));
    archive.save(identity);
    println!("{archive:?}");
}
