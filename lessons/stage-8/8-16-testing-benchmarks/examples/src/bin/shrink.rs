use policy_lookup::{Key, Rule, SAMPLE, TRAVEL_V1, find_linear};

/// 待测的查找：同一个键有几条时，错用了最后一条。
fn last_match(rules: &[Rule<'static>], key: Key<'static>) -> Option<u32> {
    let found = rules.iter().rev().find(|rule| rule.key == key);
    found.map(|rule| rule.limit)
}

fn fails(rules: &[Rule<'static>], key: Key<'static>) -> bool {
    last_match(rules, key) != find_linear(rules, key).limit
}

/// 一个很小的伪随机数生成器。种子相同，生成的序列就相同。
struct Random(u64);

impl Random {
    fn below(&mut self, limit: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % limit
    }

    fn catalog(&mut self) -> Vec<Rule<'static>> {
        (0..self.below(12))
            .map(|_| Rule {
                key: Key {
                    version: self.below(4) as u16 + 1,
                    ..TRAVEL_V1
                },
                limit: 500 + self.below(4) as u32 * 50,
            })
            .collect()
    }
}

/// 一次去掉一条，仍然能复现就保留去掉后的样子，直到一条也去不掉。
fn shrink(mut rules: Vec<Rule<'static>>, key: Key<'static>) -> Vec<Rule<'static>> {
    let mut i = 0;
    while i < rules.len() {
        let mut smaller = rules.clone();
        smaller.remove(i);
        if fails(&smaller, key) {
            rules = smaller;
            i = 0;
        } else {
            i += 1;
        }
    }
    rules
}

fn show(title: &str, rules: &[Rule<'static>]) {
    let rows: Vec<_> = rules
        .iter()
        .map(|rule| format!("v{}={}", rule.key.version, rule.limit))
        .collect();
    println!("{title}（{} 条）{}", rules.len(), rows.join(" "));
}

fn main() {
    let mut random = Random(816);
    for round in 1..=100 {
        let rules = random.catalog();
        let keys = SAMPLE.map(|rule| rule.key);
        if let Some(key) = keys.into_iter().find(|&key| fails(&rules, key)) {
            println!("第 {round} 组输入失败，查的是 v{}", key.version);
            show("原始反例", &rules);
            show("缩小以后", &shrink(rules, key));
            return;
        }
    }
    println!("100 组都通过");
}
