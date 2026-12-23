struct Rule<F: Fn(&str) -> bool> {
    name: &'static str,
    matches: F,
}

impl<F: Fn(&str) -> bool> Rule<F> {
    fn check(&self, scope: &str) -> bool {
        (self.matches)(scope)
    }
}

type Matcher = Box<dyn Fn(&str) -> bool>;

struct RuleBook {
    rules: Vec<(&'static str, Matcher)>,
}

impl RuleBook {
    fn first_match(&self, scope: &str) -> Option<&'static str> {
        self.rules
            .iter()
            .find(|(_, matches)| matches(scope))
            .map(|(name, _)| *name)
    }
}

fn main() {
    let wanted = String::from("travel/expense-policy@2");
    let rule = Rule {
        name: "差旅第 2 版",
        matches: move |scope| scope == wanted,
    };
    println!("{}：{}", rule.name, rule.check("travel/expense-policy@2"));

    let library = String::from("finance/");
    let book = RuleBook {
        rules: vec![
            ("财务库", Box::new(move |scope| scope.starts_with(&library))),
            ("第 1 版", Box::new(|scope| scope.ends_with("@1"))),
        ],
    };
    for scope in [
        "finance/expense-policy@2",
        "travel/expense-policy@1",
        "hr/leave@3",
    ] {
        println!("{scope} → {:?}", book.first_match(scope));
    }
    println!("泛型字段 {} 字节", size_of_val(&rule.matches));
    println!("Box 字段 {} 字节", size_of::<Matcher>());
}
