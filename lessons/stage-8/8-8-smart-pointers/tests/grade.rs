use std::fmt::Debug;
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::sync::{Barrier, mpsc};
use std::thread;
use std::time::Duration;

use policy_cache::{LocalCache, PolicyId, PolicySource, ThreadCache};

fn check<T: Debug + PartialEq>(detail: &str, expected: T, actual: T) {
    if expected != actual {
        panic!("{detail}\n期望：{expected:?}\n实际：{actual:?}");
    }
}

fn observe<T>(detail: &str, run: impl FnOnce() -> T) -> T {
    match catch_unwind(AssertUnwindSafe(run)) {
        Ok(value) => value,
        Err(error) => {
            let message = error
                .downcast_ref::<String>()
                .map(String::as_str)
                .or_else(|| error.downcast_ref::<&str>().copied());
            if matches!(
                message,
                Some("RefCell already borrowed" | "RefCell already mutably borrowed")
            ) {
                panic!(
                    "{detail}\n期望：先释放读守卫再写入，或用一次写借用完成查询与插入\n实际：前一个 RefCell 借用仍生效，新的借用发生冲突"
                );
            }
            panic!("{detail}\n期望：查询正常结束并返回结果\n实际：查询中途触发了 panic");
        }
    }
}

fn travel(version: &str) -> PolicyId {
    PolicyId::new("travel", "expense-policy", version)
}

fn distinct_policies() -> [(PolicyId, u32); 7] {
    [
        (travel("v1"), 500),
        (travel("v2"), 650),
        (PolicyId::new("finance", "expense-policy", "v2"), 380),
        (PolicyId::new("travel", "visitor-policy", "v2"), 220),
        (PolicyId::new("a/b", "c", "d"), 350),
        (PolicyId::new("a", "b/c", "d"), 700),
        (PolicyId::new("travel", "restricted-policy", "v1"), 0),
    ]
}

#[test]
fn source_queries_full_identity() {
    let entries = distinct_policies();
    let source = entries
        .iter()
        .fold(PolicySource::End, |source, (id, rate)| {
            source.prepend(id.clone(), *rate)
        });
    for (id, rate) in entries {
        let detail = format!("查询 {id:?} 时需匹配完整身份");
        check(&detail, Some(rate), observe(&detail, || source.find(&id)));
    }
}

#[test]
fn source_follows_fallback() {
    let first = PolicyId::new("ops", "visiting", "beta");
    let last = PolicyId::new("ops", "visiting", "alpha");
    let source = PolicySource::End
        .prepend(last.clone(), 433)
        .prepend(first, 511);
    let detail = "第一个节点不匹配时，继续查找后续节点";
    check(detail, Some(433), observe(detail, || source.find(&last)));
    let source = source.prepend(last.clone(), 950);
    let detail = "链上有多个身份相同的节点时，返回最先匹配的额度";
    check(detail, Some(950), observe(detail, || source.find(&last)));
    let detail = "链表走到末尾还未命中时返回空结果";
    let missing = PolicyId::new("ops", "visiting", "missing");
    check(detail, None, observe(detail, || source.find(&missing)));
}

#[test]
fn local_hits_skip_loader() {
    for rate in [617, 0] {
        let cache = LocalCache::default();
        let detail = format!("缓存已存额度 {rate}，同一单线程句柄再次查询时应跳过加载");
        let mut loads = 0;
        let values = observe(&detail, || {
            let first = cache.get_or_load(travel("v2"), || {
                loads += 1;
                rate
            });
            let second = cache.get_or_load(travel("v2"), || {
                loads += 1;
                918
            });
            (first, second, loads)
        });
        check(&detail, (rate, rate, 1), values);
    }
}

#[test]
fn local_clones_share_entries() {
    let sidebar = {
        let original = LocalCache::default();
        let form = original.clone();
        let sidebar = original.clone();
        let detail = "从空缓存克隆的两个句柄应看到彼此写入的条目";
        let entries = observe(detail, || {
            form.get_or_load(travel("v1"), || 527);
            sidebar.get_or_load(travel("v2"), || 675);
            (
                sidebar.get_or_load(travel("v1"), || 0),
                form.get_or_load(travel("v2"), || 0),
            )
        });
        check(detail, (527, 675), entries);

        let separate = LocalCache::default();
        let detail = "同线程独立创建的缓存应分别保存同一键的额度";
        let entries = observe(detail, || {
            (
                form.get_or_load(travel("v1"), || 690),
                separate.get_or_load(travel("v1"), || 690),
            )
        });
        check(detail, (527, 690), entries);

        sidebar
    };
    let detail = "原句柄离开后，仍存在的克隆应保留同一份缓存";
    check(
        detail,
        675,
        observe(detail, || sidebar.get_or_load(travel("v2"), || 0)),
    );
}

#[test]
fn local_keeps_policy_keys_distinct() {
    let cache = LocalCache::default();
    let entries = distinct_policies();
    for (id, rate) in &entries {
        let detail = format!("首次加载 {id:?} 时，身份不同的已有条目不能干扰结果");
        check(
            &detail,
            *rate,
            observe(&detail, || cache.get_or_load(id.clone(), || *rate)),
        );
    }
    for (id, rate) in entries {
        let detail = format!("从缓存重读 {id:?} 时，应返回自己的额度");
        check(
            &detail,
            rate,
            observe(&detail, || cache.get_or_load(id, || 0)),
        );
    }
}

#[test]
fn threads_load_same_key_once() {
    let detail = "两个线程查同一条未缓存规则时，应共用一次加载的结果";
    let cache = ThreadCache::default();
    let first_cache = cache.clone();
    let second_cache = cache.clone();
    let ready = Barrier::new(3);
    thread::scope(|scope| {
        let (loading, loads) = mpsc::channel();
        let start_worker = |worker: ThreadCache, rate, released: mpsc::Receiver<()>| {
            let loading = loading.clone();
            let ready = &ready;
            scope.spawn(move || {
                ready.wait();
                worker.get_or_load(travel("v1"), || {
                    let _ = loading.send(rate);
                    let _ = released.recv();
                    rate
                })
            })
        };
        let (release_first, first_released) = mpsc::channel();
        let (release_second, second_released) = mpsc::channel();
        let first = start_worker(first_cache, 511, first_released);
        let second = start_worker(second_cache, 822, second_released);
        drop(loading);
        ready.wait();

        // 两个工作线程都已抵达查询入口。错误实现会在写回前发出第二次加载事件。
        // 等待上限只负责打开门闩，最终用加载次数和实际返回值判定。
        let mut loaded_rates = Vec::new();
        for _ in 0..2 {
            let Ok(rate) = loads.recv_timeout(Duration::from_secs(2)) else {
                break;
            };
            loaded_rates.push(rate);
        }
        drop((release_first, release_second));

        let (first, second) = (first.join(), second.join());
        let outcomes = observe(detail, || (first.unwrap(), second.unwrap()));
        loaded_rates.extend(loads.try_iter());
        check(detail, 1, loaded_rates.len());
        let rate = loaded_rates[0];
        check(detail, (rate, rate), outcomes);
    });
}

#[test]
fn thread_clones_preserve_policy_keys() {
    let detail = "多个线程填入的条目应保存在同一份缓存，同时按完整身份区分";
    let cache = ThreadCache::default();
    let entries = distinct_policies();
    let handles = entries.clone().map(|(id, rate)| {
        let worker = cache.clone();
        thread::spawn(move || worker.get_or_load(id, || rate))
    });
    for handle in handles {
        observe(detail, || handle.join().unwrap());
    }
    for (id, rate) in entries {
        let detail = format!("线程汇合后读取 {id:?} 时，应看到对应的已缓存值");
        let mut loads = 0;
        let cached = observe(&detail, || {
            cache.get_or_load(id, || {
                loads += 1;
                u32::MAX
            })
        });
        check(&detail, (rate, 0), (cached, loads));
    }
}

#[test]
fn thread_cache_instances_are_independent() {
    let detail = "独立构造的线程缓存不可串用相同制度的缓存值";
    let first = ThreadCache::default();
    let second = ThreadCache::default();
    let actual = observe(detail, || {
        let other = thread::spawn(move || first.get_or_load(travel("v2"), || 621));
        let first_rate = other.join().unwrap();
        let second_rate = second.get_or_load(travel("v2"), || 639);
        (first_rate, second_rate)
    });
    check(detail, (621, 639), actual);
}
