use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::thread;
use std::time::{Duration, Instant};

fn load(rate: u32) -> u32 {
    thread::sleep(Duration::from_millis(100));
    rate
}

#[derive(Default)]
struct OneLock {
    rates: Mutex<HashMap<&'static str, u32>>,
}

impl OneLock {
    fn get(&self, version: &'static str, rate: u32) -> u32 {
        let mut rates = self.rates.lock().unwrap();
        *rates.entry(version).or_insert_with(|| load(rate))
    }
}

#[derive(Default)]
struct PerKey {
    slots: Mutex<HashMap<&'static str, Arc<OnceLock<u32>>>>,
}

impl PerKey {
    fn get(&self, version: &'static str, rate: u32) -> u32 {
        let slot = {
            let mut slots = self.slots.lock().unwrap();
            Arc::clone(slots.entry(version).or_default())
        };
        *slot.get_or_init(|| load(rate))
    }
}

fn timed(name: &str, get: impl Fn(&'static str, u32) -> u32 + Sync) {
    let started = Instant::now();
    thread::scope(|scope| {
        for (version, rate) in [("v1", 500), ("v2", 650), ("v1", 500), ("v2", 650)] {
            let get = &get;
            scope.spawn(move || get(version, rate));
        }
    });
    let tenths = started.elapsed().as_millis() / 100;
    println!("{name}：约 {} 毫秒", tenths * 100);
}

fn main() {
    let (one_lock, per_key) = (OneLock::default(), PerKey::default());
    timed("整张表一把锁", |version, rate| {
        one_lock.get(version, rate)
    });
    timed("每个键一个 OnceLock", |version, rate| {
        per_key.get(version, rate)
    });
}
