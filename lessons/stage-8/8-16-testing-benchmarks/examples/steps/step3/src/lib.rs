// #region data
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Key<'a> {
    pub library: &'a str,
    pub document: &'a str,
    pub version: u16,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Rule<'a> {
    pub key: Key<'a>,
    pub limit: u32,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Lookup {
    pub limit: Option<u32>,
    pub comparisons: usize,
}
// #endregion data

// #region linear
pub fn find_linear(rules: &[Rule<'_>], key: Key<'_>) -> Lookup {
    let mut comparisons = 0;
    for rule in rules {
        comparisons += 1;
        if rule.key == key {
            return Lookup {
                limit: Some(rule.limit),
                comparisons,
            };
        }
    }
    Lookup {
        limit: None,
        comparisons,
    }
}
// #endregion linear

// #region catalog
pub struct Catalog<'a> {
    rules: Vec<Rule<'a>>,
}

impl<'a> Catalog<'a> {
    pub fn new(rules: &[Rule<'a>]) -> Self {
        let mut rules = rules.to_vec();
        rules.sort_by_key(|rule| rule.key);
        Self { rules }
    }

    pub fn find(&self, key: Key<'_>) -> Lookup {
        let mut comparisons = 0;
        let position = self.rules.partition_point(|rule| {
            comparisons += 1;
            rule.key < key
        });
        let limit = self.rules.get(position).and_then(|rule| {
            comparisons += 1;
            (rule.key == key).then_some(rule.limit)
        });
        Lookup { limit, comparisons }
    }
}
// #endregion catalog

// #region fixtures
pub const TRAVEL_V1: Key<'static> = Key {
    library: "travel",
    document: "expense-policy",
    version: 1,
};
pub const TRAVEL_V2: Key<'static> = Key {
    version: 2,
    ..TRAVEL_V1
};
pub const FINANCE_V2: Key<'static> = Key {
    library: "finance",
    ..TRAVEL_V2
};
pub const SAMPLE: [Rule<'static>; 3] = [
    Rule {
        key: TRAVEL_V1,
        limit: 500,
    },
    Rule {
        key: FINANCE_V2,
        limit: 320,
    },
    Rule {
        key: TRAVEL_V2,
        limit: 650,
    },
];
// #endregion fixtures

// #region workload
pub fn workload(size: u16) -> Vec<Rule<'static>> {
    (1..=size)
        .rev()
        .map(|version| Rule {
            key: Key {
                version,
                ..TRAVEL_V1
            },
            limit: 500 + u32::from(version),
        })
        .collect()
}
// #endregion workload

// #region mismatch
#[derive(Debug, PartialEq, Eq)]
pub struct Mismatch {
    pub rules: Vec<Rule<'static>>,
    pub key: Key<'static>,
    pub expected: Option<u32>,
    pub actual: Option<u32>,
}
// #endregion mismatch

// #region property
pub fn check_lookup(
    candidate: impl Fn(&[Rule<'static>], Key<'static>) -> Option<u32>,
) -> Result<(), Mismatch> {
    let choices = [
        SAMPLE[0],
        SAMPLE[1],
        SAMPLE[2],
        Rule {
            limit: 700,
            ..SAMPLE[2]
        },
    ];
    let missing = Key {
        version: 99,
        ..TRAVEL_V1
    };
    for length in 0..=3 {
        for mut code in 0..choices.len().pow(length) {
            let mut rules = Vec::new();
            for _ in 0..length {
                rules.push(choices[code % choices.len()]);
                code /= choices.len();
            }
            for key in [TRAVEL_V1, TRAVEL_V2, FINANCE_V2, missing] {
                let expected = find_linear(&rules, key).limit;
                let actual = candidate(&rules, key);
                if expected != actual {
                    return Err(Mismatch {
                        rules,
                        key,
                        expected,
                        actual,
                    });
                }
            }
        }
    }
    Ok(())
}
// #endregion property

// #region unit
#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn selects_the_requested_version() {
        assert_eq!(find_linear(&SAMPLE, TRAVEL_V1).limit, Some(500));
        assert_eq!(find_linear(&SAMPLE, TRAVEL_V2).limit, Some(650));
    }
    // #endregion unit

    // #region property_test
    #[test]
    fn catalog_agrees_with_linear_search() -> Result<(), Mismatch> {
        check_lookup(|rules, key| Catalog::new(rules).find(key).limit)
    }
    // #endregion property_test
}
