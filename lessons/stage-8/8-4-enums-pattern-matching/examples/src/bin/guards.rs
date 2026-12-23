enum Review {
    Awaiting { version: u32, nightly_limit: u32 },
    Approved { version: u32 },
}

fn advice(review: &Review, latest: u32) -> String {
    match review {
        Review::Awaiting { version, .. } if *version < latest => {
            format!("v{version} 已经过时，先换成 v{latest}")
        }
        Review::Awaiting {
            nightly_limit: limit,
            ..
        } if *limit > 1000 => format!("每晚 {limit} 元偏高，请主管一起看"),
        Review::Awaiting { version, .. } => format!("可以审核 v{version}"),
        Review::Approved { version } => format!("v{version} 已经批准"),
    }
}

fn main() {
    let latest = 2;
    let reviews = [
        Review::Awaiting {
            version: 1,
            nightly_limit: 500,
        },
        Review::Awaiting {
            version: 2,
            nightly_limit: 1200,
        },
        Review::Awaiting {
            version: 2,
            nightly_limit: 650,
        },
        Review::Approved { version: 1 },
    ];
    for review in &reviews {
        println!("{}", advice(review, latest));
    }
}
