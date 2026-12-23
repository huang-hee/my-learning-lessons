/// 一笔住宿报销申请，金额单位是元。
#[derive(Debug)]
pub struct Claim {
    pub nights: u32,
    pub amount: u32,
}

impl Claim {
    /// 按每晚额度算出这次住宿的总上限。
    pub fn total_limit(&self, per_night: u32) -> u32 {
        per_night * self.nights
    }

    /// 申请金额没有超过上限，等于上限也算。
    pub fn is_within(&self, limit: u32) -> bool {
        self.amount <= limit
    }
}

/// 制度版本对应的每晚额度。
pub fn nightly_limit(version: &str) -> u32 {
    if version == "v1" { 500 } else { 650 }
}
