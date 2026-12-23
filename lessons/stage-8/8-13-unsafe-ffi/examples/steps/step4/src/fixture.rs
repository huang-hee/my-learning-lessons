/// 资料库里的一条住宿标准。`nightly` 是录入时的原文。
pub struct Policy {
    pub key: &'static str,
    nightly: &'static str,
}

pub const POLICIES: [Policy; 4] = [
    Policy {
        key: "travel/expense-policy@v1",
        nightly: "500",
    },
    Policy {
        key: "travel/expense-policy@v2",
        nightly: "650",
    },
    Policy {
        key: "finance/expense-policy@v2",
        nightly: "900",
    },
    // 早年录入的坏记录：金额写成了汉字。
    Policy {
        key: "travel/expense-policy@v0",
        nightly: "三百八",
    },
];

impl Policy {
    /// 每晚上限，单位元。金额不是数字时 panic，代表依赖的代码里有一个没处理的情况。
    pub fn limit(&self) -> u32 {
        self.nightly.parse().expect("制度里的金额不是数字")
    }
}
