use std::{
    cell::RefCell,
    collections::HashSet,
    hint::black_box,
    time::{Duration, Instant},
};

use policy_lookup::{
    Catalog, FINANCE_V2, Key, Lookup, Rule, SAMPLE, TRAVEL_V1, TRAVEL_V2, check_lookup,
    find_linear, workload,
};

fn expect<T: std::fmt::Debug + PartialEq>(actual: T, expected: T, action: &str) {
    if actual != expected {
        panic!("{action}\n期望：{expected:?}\n实际：{actual:?}");
    }
}

#[test]
fn selects_full_identity() {
    let tax = Key {
        document: "tax-policy",
        ..TRAVEL_V2
    };
    let mut rules = SAMPLE.to_vec();
    rules.insert(
        0,
        Rule {
            key: tax,
            limit: 200,
        },
    );
    let catalog = Catalog::new(&rules);
    for (key, limit) in [
        (TRAVEL_V1, 500),
        (FINANCE_V2, 320),
        (TRAVEL_V2, 650),
        (tax, 200),
    ] {
        for actual in [find_linear(&rules, key).limit, catalog.find(key).limit] {
            expect(actual, Some(limit), &format!("查询 {key:?} 时取错了记录"));
        }
    }
}

#[test]
fn rejects_unknown_keys() {
    let catalog = Catalog::new(&SAMPLE);
    for missing in [
        Key {
            version: 99,
            ..TRAVEL_V1
        },
        Key {
            library: "legal",
            ..TRAVEL_V1
        },
        Key {
            document: "tax-policy",
            ..TRAVEL_V1
        },
        Key {
            version: 0,
            ..FINANCE_V2
        },
    ] {
        expect(
            find_linear(&SAMPLE, missing).limit,
            None,
            "线性查找把缺失的键认成了已有制度",
        );
        expect(
            catalog.find(missing).limit,
            None,
            "索引把缺失的键认成了已有制度",
        );
    }
    expect(
        Catalog::new(&[]).find(TRAVEL_V1).limit,
        None,
        "空目录返回了住宿限额",
    );
}

#[test]
fn keeps_first_duplicate() {
    for (first, second) in [(650, 900), (900, 650)] {
        let rules = [
            Rule {
                key: TRAVEL_V2,
                limit: first,
            },
            SAMPLE[1],
            Rule {
                key: TRAVEL_V2,
                limit: second,
            },
        ];
        expect(
            find_linear(&rules, TRAVEL_V2).limit,
            Some(first),
            &format!("同键金额依次为 {first}、{second} 时，线性查找应采用输入中的第一条"),
        );
        expect(
            Catalog::new(&rules).find(TRAVEL_V2).limit,
            Some(first),
            &format!("同键金额依次为 {first}、{second} 时，索引查找应采用输入中的第一条"),
        );
    }

    // 重复键多、目录长一些，排序时打乱同键记录的先后就会露出来。
    let rules: Vec<_> = (0..300)
        .map(|n| Rule {
            key: Key {
                version: n * 7 % 11,
                ..TRAVEL_V1
            },
            limit: 500 + u32::from(n),
        })
        .collect();
    let catalog = Catalog::new(&rules);
    for version in 0..11 {
        let key = Key {
            version,
            ..TRAVEL_V1
        };
        expect(
            catalog.find(key).limit,
            by_key(&rules, key),
            &format!("300 条制度只有 11 个不同的键，索引没有按输入顺序采用 v{version} 的第一条"),
        );
    }
}

fn by_key(rules: &[Rule<'_>], key: Key<'_>) -> Option<u32> {
    rules
        .iter()
        .find(|rule| rule.key == key)
        .map(|rule| rule.limit)
}

#[test]
fn checks_reference_and_validates_mismatch() {
    expect(check_lookup(by_key), Ok(()), "属性检查拒绝了正确的查找结果");
    let wrong = |rules: &[Rule<'static>], key| by_key(rules, key).or(Some(u32::MAX));
    let Err(failure) = check_lookup(wrong) else {
        panic!(
            "属性检查放过了缺失键返回金额的实现\n期望：返回一个可重放的缺失键反例\n实际：检查返回通过"
        );
    };
    expect(
        failure.expected,
        by_key(&failure.rules, failure.key),
        "反例中的期望无法用原始输入重放",
    );
    expect(
        failure.actual,
        wrong(&failure.rules, failure.key),
        "反例中的实际值与错误实现不一致",
    );
    if failure.expected == failure.actual {
        panic!(
            "返回的样本无法复现错误\n期望：期望和实际不相等\n实际：两者都是 {:?}",
            failure.actual
        );
    }
}

#[test]
fn checks_duplicate_property() {
    let wrong = |rules: &[Rule<'static>], key| {
        rules
            .iter()
            .rev()
            .find(|rule| rule.key == key)
            .map(|rule| rule.limit)
    };
    let Err(failure) = check_lookup(wrong) else {
        panic!(
            "属性检查放过了使用最后一条重复记录的实现\n期望：返回一个可重放的重复键反例\n实际：检查返回通过"
        );
    };
    let replay = (
        by_key(&failure.rules, failure.key),
        wrong(&failure.rules, failure.key),
    );
    expect(
        (failure.expected, failure.actual),
        replay,
        "重复键反例的结果无法重放",
    );
    if replay.0 == replay.1 {
        panic!("重复键样本无法分辨保留第一条与最后一条\n期望：期望和实际不相等\n实际：{replay:?}");
    }
}

type Lookups = fn(&[Rule<'static>], Key<'static>) -> Option<u32>;

#[test]
fn tries_many_catalogs() {
    // 用正确的查找记下检查函数试过哪些目录，不限定它们是列出来的还是随机生成的。
    let seen = RefCell::new(HashSet::new());
    let result = check_lookup(|rules, key| {
        seen.borrow_mut().insert(format!("{rules:?}"));
        by_key(rules, key)
    });
    expect(result, Ok(()), "属性检查拒绝了正确的查找结果");
    let tried = seen.into_inner().len();
    if tried < 20 {
        panic!(
            "属性检查试过的目录太少，换一种输入出的错发现不了\n期望：至少 20 个不同的目录\n实际：{tried} 个"
        );
    }

    // 每一种只在特定形状的输入上出错，漏掉那种形状的检查会放过它。
    let defects: [(&str, Lookups); 6] = [
        ("目录为空时返回了金额", |rules, key| {
            by_key(rules, key).or(rules.is_empty().then_some(500))
        }),
        ("目录只有一条时查不到", |rules, key| {
            by_key(rules, key).filter(|_| rules.len() != 1)
        }),
        ("目录有 3 条以上时查不到", |rules, key| {
            by_key(rules, key).filter(|_| rules.len() < 3)
        }),
        ("目录有几条时漏看第一条", |rules, key| {
            by_key(&rules[usize::from(rules.len() > 1)..], key)
        }),
        ("目录有几条时漏看最后一条", |rules, key| {
            by_key(&rules[..rules.len() - usize::from(rules.len() > 1)], key)
        }),
        (
            "只比文档名和版本，没有比资料库",
            |rules, key| {
                rules
                    .iter()
                    .find(|rule| {
                        (rule.key.document, rule.key.version) == (key.document, key.version)
                    })
                    .map(|rule| rule.limit)
            },
        ),
    ];
    for (defect, wrong) in defects {
        let Err(failure) = check_lookup(wrong) else {
            panic!(
                "属性检查放过了一种错误的查找：{defect}\n期望：返回一个可重放的反例\n实际：检查返回通过"
            );
        };
        let replay = (
            by_key(&failure.rules, failure.key),
            wrong(&failure.rules, failure.key),
        );
        expect(
            (failure.expected, failure.actual),
            replay,
            &format!("反例的结果无法重放，这次的错误是：{defect}"),
        );
        if replay.0 == replay.1 {
            panic!(
                "返回的样本无法复现错误：{defect}\n期望：期望和实际不相等\n实际：两者都是 {:?}",
                replay.0
            );
        }
    }
}

#[test]
fn reports_linear_comparisons() {
    expect(
        find_linear(&SAMPLE, TRAVEL_V1),
        Lookup {
            limit: Some(500),
            comparisons: 1,
        },
        "第一条就命中时，只比较了一次，不应再往后看",
    );
    expect(
        find_linear(&SAMPLE, TRAVEL_V2),
        Lookup {
            limit: Some(650),
            comparisons: 3,
        },
        "从输入开头查到第三条时，需累计三次完整键比较",
    );
    expect(
        find_linear(
            &SAMPLE,
            Key {
                version: 8,
                ..TRAVEL_V1
            },
        ),
        Lookup {
            limit: None,
            comparisons: SAMPLE.len(),
        },
        "线性查找未命中时，需累计整个目录的比较次数",
    );
    expect(
        find_linear(&[], TRAVEL_V1).comparisons,
        0,
        "空目录中没有键可比较",
    );
}

#[test]
fn keeps_results_with_fewer_comparisons() {
    for size in [257, 1024] {
        let rules = workload(size);
        let catalog = Catalog::new(&rules);
        for version in [1, 9, size / 3, size + 1, 0] {
            let key = Key {
                version,
                ..TRAVEL_V1
            };
            let before = find_linear(&rules, key);
            let after = catalog.find(key);
            let expected = (1..=size)
                .contains(&version)
                .then_some(500 + u32::from(version));
            expect(
                before.limit,
                expected,
                &format!("线性对照在 v{version} 返回了错误的金额"),
            );
            expect(
                after.limit,
                expected,
                &format!("索引在 v{version} 返回了错误的金额"),
            );
            let upper = u16::BITS as usize + 2;
            if after.comparisons > upper {
                panic!(
                    "查询 {size} 条制度中的 v{version} 时，索引做了过多的完整键比较\n期望：不超过 {upper} 次\n实际：索引 {} 次，线性查找 {} 次",
                    after.comparisons, before.comparisons
                );
            }
        }
    }
}

/// 每组查 20 个键，跑几组取最快的一组。别的程序抢占 CPU 只会让某一组变慢，不会变快。
fn fastest(
    groups: &[Vec<(Key<'_>, Option<u32>)>],
    look_up: impl Fn(Key<'_>) -> Option<u32>,
) -> Duration {
    let times = groups.iter().map(|queries| {
        let start = Instant::now();
        for &(key, expected) in queries {
            let actual = black_box(look_up(black_box(key)));
            if actual != expected {
                expect(actual, expected, &format!("查询 {key:?} 的结果不对"));
            }
        }
        start.elapsed()
    });
    times.min().unwrap_or_default()
}

#[test]
fn index_is_much_faster() {
    let rules = workload(u16::MAX);
    let catalog = Catalog::new(&rules);
    // 每次都换一个键，记住以前的答案没有用。每组的键都从目录开头均匀排到末尾。
    let present: Vec<Vec<_>> = (0..20)
        .map(|group| {
            (0..20)
                .map(|n| {
                    let version = 1 + n * 3270 + group * 160;
                    let key = Key {
                        version,
                        ..TRAVEL_V1
                    };
                    (key, Some(500 + u32::from(version)))
                })
                .collect()
        })
        .collect();
    let names: Vec<String> = (0..400).map(|n| format!("expense-policy-{n}")).collect();
    let missing: Vec<_> = names
        .iter()
        .map(|document| {
            let key = Key {
                document,
                ..TRAVEL_V1
            };
            (key, None)
        })
        .collect();
    let missing: Vec<Vec<_>> = missing.chunks(20).map(<[_]>::to_vec).collect();

    // 两边在同一个进程里先后测量，比的是倍数，和电脑快慢无关。索引一组只要几微秒，多跑几组。
    for (kind, groups) in [("存在", present), ("不存在", missing)] {
        let scan = fastest(&groups[..5], |key| by_key(&rules, key));
        let index = fastest(&groups[5..], |key| catalog.find(key).limit);
        let times = scan.as_secs_f64() / index.as_secs_f64().max(1e-9);
        if times < 20.0 {
            panic!(
                "查{kind}的键时，索引并没有比逐条扫描快多少，可能仍在逐条看\n期望：在 {} 条制度里查 20 个{kind}的键，至少快 20 倍\n实际：逐条扫描用了 {scan:.1?}，索引用了 {index:.1?}，相差 {times:.1} 倍",
                rules.len()
            );
        }
    }
}
