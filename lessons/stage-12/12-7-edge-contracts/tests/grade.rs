use std::{fmt::Debug, time::Duration};

use lesson_12_7_edge_contracts::{
    AuditContext, EdgeConfig, EdgeError, PolicyResponse, handle_policy_result, parse_audit,
    retry_after,
};

fn config(fail_open: bool) -> EdgeConfig {
    EdgeConfig {
        fail_open,
        timeout: Duration::from_millis(100),
    }
}

fn expect<T: Debug + PartialEq>(scenario: &str, expected: T, actual: T) {
    if expected != actual {
        panic!("{scenario}\n期望：{expected:?}\n实际：{actual:?}");
    }
}

#[test]
fn healthy_policy_is_recorded() {
    for fail_open in [false, true] {
        expect(
            &format!("策略在 25 ms 返回允许，降级配置为 {fail_open}"),
            Ok("policy_checked"),
            handle_policy_result(
                &config(fail_open),
                PolicyResponse::Allowed(Duration::from_millis(25)),
            ),
        );
    }
}

#[test]
fn explicit_deny_is_preserved() {
    for fail_open in [false, true] {
        expect(
            &format!("策略在 25 ms 返回明确拒绝，降级配置为 {fail_open}"),
            Err(EdgeError::PolicyDenied),
            handle_policy_result(
                &config(fail_open),
                PolicyResponse::Denied(Duration::from_millis(25)),
            ),
        );
    }
}

#[test]
fn unavailable_policy_fails_closed() {
    expect(
        "策略边车不可用，当前路径没有配置降级",
        Err(EdgeError::PolicyUnavailable),
        handle_policy_result(&config(false), PolicyResponse::Unavailable),
    );
}

/// 端点允许降级而没有可用的答复：放行就要标记降级，不放行更安全，也接受。
fn expect_degraded_or_closed(scenario: &str, actual: Result<&'static str, EdgeError>) {
    if !matches!(
        actual,
        Ok("policy_degraded") | Err(EdgeError::PolicyUnavailable | EdgeError::PolicyDenied)
    ) {
        panic!(
            "{scenario}\n期望：标记 policy_degraded 后放行，或者返回 PolicyUnavailable 停止请求\n实际：{actual:?}"
        );
    }
}

#[test]
fn explicit_degrade_is_visible() {
    expect_degraded_or_closed(
        "策略边车不可用，当前路径允许降级，不能当成策略检查通过",
        handle_policy_result(&config(true), PolicyResponse::Unavailable),
    );
}

// #region 迟到的拒绝
#[test]
fn late_deny_is_still_denied() {
    for fail_open in [false, true] {
        for elapsed_ms in [100, 101, 30_000] {
            expect(
                &format!(
                    "时限 100 ms，作决定时手里已经有拒绝，它用了 {elapsed_ms} ms，降级配置为 {fail_open}"
                ),
                Err(EdgeError::PolicyDenied),
                handle_policy_result(
                    &config(fail_open),
                    PolicyResponse::Denied(Duration::from_millis(elapsed_ms)),
                ),
            );
        }
    }
}
// #endregion 迟到的拒绝

// #region 迟到的允许
#[test]
fn late_allow_is_a_failure() {
    let mut strict = config(false);
    strict.timeout = Duration::from_millis(75);
    let degradable = EdgeConfig {
        fail_open: true,
        ..strict
    };
    expect(
        "策略在 75 ms 时限之前的最后一毫秒允许请求",
        Ok("policy_checked"),
        handle_policy_result(&strict, PolicyResponse::Allowed(Duration::from_millis(74))),
    );
    for elapsed_ms in [75, 76] {
        let elapsed = Duration::from_millis(elapsed_ms);
        expect(
            &format!("收到允许结果已用 {elapsed_ms} ms 且当前路径不允许降级"),
            Err(EdgeError::PolicyUnavailable),
            handle_policy_result(&strict, PolicyResponse::Allowed(elapsed)),
        );
        expect_degraded_or_closed(
            &format!("收到允许结果已用 {elapsed_ms} ms 且当前路径允许降级"),
            handle_policy_result(&degradable, PolicyResponse::Allowed(elapsed)),
        );
    }
}
// #endregion 迟到的允许

#[test]
fn retry_backoff_grows() {
    for (attempt, ms) in [
        (0, 100),
        (1, 200),
        (2, 400),
        (3, 800),
        (4, 1600),
        (5, 3200),
        (6, 3200),
        (u32::MAX, 3200),
    ] {
        expect(
            &format!("计算第 {attempt} 次尝试之后的等待时间"),
            Duration::from_millis(ms),
            retry_after(attempt),
        );
    }
}

const AUDIT_FIELDS: [(&str, &str); 3] = [
    ("X-Subject-ID", "operator-7"),
    ("x-request-id", "req-42"),
    ("X-Tenant-ID", "ops"),
];

#[test]
fn audit_context_requires_three_ids() {
    let mut metadata = AUDIT_FIELDS.to_vec();
    metadata.insert(1, ("x-other", "ignore"));
    expect(
        "读取次序不同、字段名大小写不同的可信元数据",
        Ok(AuditContext {
            request_id: "req-42".to_owned(),
            tenant_id: "ops".to_owned(),
            subject_id: "operator-7".to_owned(),
        }),
        parse_audit(&metadata),
    );
}

#[test]
fn invalid_audit_id_is_rejected() {
    for (index, (key, value)) in AUDIT_FIELDS.into_iter().enumerate() {
        let mut missing = AUDIT_FIELDS.to_vec();
        missing.remove(index);
        expect(
            &format!("可信元数据缺少 {key}"),
            Err(EdgeError::InvalidAuditContext),
            parse_audit(&missing),
        );

        let mut blank = AUDIT_FIELDS;
        blank[index] = (key, "  ");
        expect(
            &format!("可信元数据的 {key} 只有空白字符"),
            Err(EdgeError::InvalidAuditContext),
            parse_audit(&blank),
        );

        let mut duplicate = AUDIT_FIELDS.to_vec();
        let normalized = key.to_ascii_uppercase();
        duplicate.push((&normalized, value));
        expect(
            &format!("可信元数据重复出现 {key}"),
            Err(EdgeError::InvalidAuditContext),
            parse_audit(&duplicate),
        );
    }
}
