use std::{fmt::Debug, path::Path};

use lesson_12_22_desktop_sync::{Desktop, Error, LocalState, Note, Pending, Scope};

const RECEIPT: Scope<'_> = Scope {
    workspace_id: "ops",
    event_id: "evt-18",
};

fn succeeded<T, E: Debug>(actual: Result<T, E>, operation: &str) -> T {
    match actual {
        Ok(value) => value,
        Err(error) => panic!("{operation}失败\n期望：返回成功结果\n实际：{error:?}"),
    }
}

fn same<T: Debug + PartialEq>(actual: T, expected: T, operation: &str) {
    if actual != expected {
        panic!("{operation}\n期望：{expected:?}\n实际：{actual:?}");
    }
}

fn rejected<T: Debug>(actual: Result<T, Error>, expected: &str, operation: &str) {
    let code = match &actual {
        Err(Error::InvalidText) => "InvalidText",
        Err(Error::Unresolved) => "Unresolved",
        Err(Error::StaleResponse) => "StaleResponse",
        _ => "",
    };
    if code != expected {
        panic!("{operation}\n期望：{expected}\n实际：{actual:?}");
    }
}

fn note(version: i64, text: &str) -> Note {
    Note {
        version,
        text: text.to_owned(),
    }
}

fn temp() -> tempfile::TempDir {
    succeeded(tempfile::tempdir(), "创建判题临时目录")
}

fn open(home: &Path) -> Desktop {
    succeeded(Desktop::open(home), "打开设备的本地库")
}

fn pending(state: &LocalState) -> &Pending {
    match &state.pending {
        Some(item) => item,
        None => {
            panic!("保存后没有待发操作\n期望：待发操作含操作键、版本和文字\n实际：pending=None")
        }
    }
}

#[test]
fn device_id_survives_reopen() {
    let first = temp();
    let second = temp();
    let id = succeeded(open(first.path()).device_id(), "读取第一台设备编号");
    let reopened = succeeded(open(first.path()).device_id(), "重开并读取设备编号");
    let other = succeeded(open(second.path()).device_id(), "读取另一台设备编号");
    same(reopened, id.clone(), "设备编号随重开而改变");
    if id.trim().is_empty() || other.trim().is_empty() || id == other {
        panic!("不同本地库的设备编号不能区分\n期望：两个不同的非空编号\n实际：{id:?} 和 {other:?}");
    }
}

#[test]
fn cache_version_does_not_regress() {
    let home = temp();
    let mut desktop = open(home.path());
    let initial = succeeded(desktop.read(&RECEIPT), "读尚未缓存的回执");
    same(initial.note, note(0, ""), "首次读取的备注基线错误");
    succeeded(
        desktop.refresh(&RECEIPT, note(7, "审批号 C-7")),
        "缓存云端第 7 版",
    );
    succeeded(
        desktop.refresh(&RECEIPT, note(4, "旧审批号")),
        "刷新迟到的第 4 版",
    );
    drop(desktop);
    let mut desktop = open(home.path());
    let cached = succeeded(desktop.read(&RECEIPT), "重开后离线读缓存");
    same(
        cached.note,
        note(7, "审批号 C-7"),
        "重开后没有读到已缓存的最新版",
    );
    let newer = succeeded(
        desktop.refresh(&RECEIPT, note(8, "审批号 C-8")),
        "缓存云端第 8 版",
    );
    same(
        newer.note,
        note(8, "审批号 C-8"),
        "更高的云端版本未进入缓存",
    );
}

#[test]
fn save_keeps_original_request_on_disk() {
    let home = temp();
    let mut desktop = open(home.path());
    succeeded(
        desktop.refresh(&RECEIPT, note(4, "云端基线")),
        "写入云端基线",
    );
    for invalid in ["　\n ", &"核".repeat(501)] {
        rejected(
            desktop.save(&RECEIPT, invalid),
            "InvalidText",
            "非法备注不应入队",
        );
    }
    let original = format!(" 核{} ", "对".repeat(497));
    let saved = succeeded(desktop.save(&RECEIPT, &original), "保存 500 个码点的备注");
    let request = pending(&saved);
    same(request.base_version, 4, "待发操作没有带上保存时的基线版本");
    same(
        request.text.as_str(),
        original.as_str(),
        "待发操作没有保留备注原文",
    );
    if request.key.is_empty() {
        panic!("待发操作无法重试\n期望：有效操作键\n实际：空字符串");
    }
    drop(desktop);
    let again = succeeded(open(home.path()).read(&RECEIPT), "重开后读取待发操作");
    same(again, saved, "重开后待发操作发生变化");
    let disk = succeeded(
        std::fs::read(home.path().join("desktop.sqlite3")),
        "读取本地数据库文件",
    );
    same(
        disk.starts_with(b"SQLite format 3\0"),
        true,
        "待发备注没有使用约定的 SQLite 文件",
    );
}

#[test]
fn pending_survives_refresh_and_second_save() {
    let home = temp();
    let mut desktop = open(home.path());
    succeeded(
        desktop.refresh(&RECEIPT, note(1, "已知云端原文")),
        "缓存第 1 版",
    );
    let saved = succeeded(desktop.save(&RECEIPT, "我的备注"), "保存待发备注");
    let refreshed = succeeded(
        desktop.refresh(&RECEIPT, note(2, "网页上的新备注")),
        "刷新时收到第 2 版",
    );
    same(
        refreshed,
        saved.clone(),
        "未决时的普通刷新改动了待发备注或版本",
    );
    rejected(
        desktop.save(&RECEIPT, "另一份文字"),
        "Unresolved",
        "第二次保存应停下来",
    );
    same(
        succeeded(desktop.read(&RECEIPT), "读取未决操作"),
        saved,
        "重复保存覆盖了原操作",
    );
}

#[test]
fn notes_are_isolated_by_workspace_and_event() {
    let home = temp();
    let mut desktop = open(home.path());
    let first = succeeded(desktop.save(&RECEIPT, "运营工作区"), "保存原工作区的备注");
    let alternatives = [
        Scope {
            workspace_id: "finance",
            event_id: RECEIPT.event_id,
        },
        Scope {
            workspace_id: RECEIPT.workspace_id,
            event_id: "evt-19",
        },
    ];
    let mut keys = vec![pending(&first).key.clone()];
    for scope in alternatives {
        same(
            succeeded(desktop.read(&scope), "读取不同归属的回执"),
            LocalState::default(),
            "隔离失败，读到了另一条回执的状态",
        );
        let state = succeeded(desktop.save(&scope, "独立草稿"), "给不同回执保存独立备注");
        keys.push(pending(&state).key.clone());
    }
    keys.sort();
    keys.dedup();
    same(keys.len(), 3, "不同操作共用了一个幂等键");
    same(
        succeeded(desktop.read(&RECEIPT), "再次读取原工作区"),
        first,
        "其他回执写入覆盖了原备注",
    );
}

#[test]
fn ack_requires_matching_key_version_and_text() {
    let home = temp();
    let mut desktop = open(home.path());
    succeeded(desktop.refresh(&RECEIPT, note(2, "第 2 版")), "缓存第 2 版");
    let saved = succeeded(desktop.save(&RECEIPT, "核对完毕"), "创建待发操作");
    let key = &pending(&saved).key;
    for (response_key, response) in [
        ("another-key", note(3, "核对完毕")),
        (key.as_str(), note(2, "核对完毕")),
        (key.as_str(), note(4, "核对完毕")),
        (key.as_str(), note(3, "别人的备注")),
    ] {
        rejected(
            desktop.ack(&RECEIPT, response_key, response),
            "StaleResponse",
            "不匹配的回执不能确认",
        );
        same(
            succeeded(desktop.read(&RECEIPT), "读取还在排队的原操作"),
            saved.clone(),
            "不匹配的回执改变了队列",
        );
    }
    let confirmed = succeeded(
        desktop.ack(&RECEIPT, key, note(3, "核对完毕")),
        "确认匹配的成功回执",
    );
    same(
        confirmed,
        LocalState {
            note: note(3, "核对完毕"),
            pending: None,
            conflict: None,
        },
        "确认后仍在排队或基线未更新",
    );
    drop(desktop);
    let disk = succeeded(open(home.path()).read(&RECEIPT), "重开后读已确认的缓存");
    same(disk.note, note(3, "核对完毕"), "已确认的缓存未落盘");
    same(disk.pending, None, "已确认的待发操作重开后仍存在");
}

#[test]
fn accept_explicitly_adopts_cloud_conflict() {
    let home = temp();
    let mut desktop = open(home.path());
    let saved = succeeded(desktop.save(&RECEIPT, "本地草稿"), "保存本地稿");
    let key = &pending(&saved).key;
    rejected(
        desktop.conflict(&RECEIPT, "old-key", note(3, "云端稿")),
        "StaleResponse",
        "旧操作不能进入冲突",
    );
    rejected(
        desktop.conflict(&RECEIPT, key, note(0, "")),
        "StaleResponse",
        "同版云端快照不能进入冲突",
    );
    let conflicted = succeeded(
        desktop.conflict(&RECEIPT, key, note(3, "云端稿")),
        "保存云端冲突内容",
    );
    same(&conflicted.note, &saved.note, "冲突直接更新了基线");
    same(&conflicted.pending, &saved.pending, "冲突丢失了本地稿");
    same(
        conflicted.conflict.as_ref(),
        Some(&note(3, "云端稿")),
        "没有记录可供比较的云端稿",
    );
    rejected(
        desktop.ack(&RECEIPT, key, note(1, "本地草稿")),
        "StaleResponse",
        "进入冲突后，迟到的成功回执不能代替人工选择",
    );
    same(
        succeeded(desktop.read(&RECEIPT), "读取冲突中的两份备注"),
        conflicted,
        "迟到的成功回执改变了待人工处理的冲突",
    );
    rejected(
        desktop.conflict(&RECEIPT, key, note(2, "较早云端稿")),
        "StaleResponse",
        "迟到的冲突不能让云端比较版本倒退",
    );
    drop(desktop);
    let mut desktop = open(home.path());
    let accepted = succeeded(desktop.accept(&RECEIPT), "重开后选择保留云端");
    same(
        accepted,
        LocalState {
            note: note(3, "云端稿"),
            pending: None,
            conflict: None,
        },
        "明确保留云端后状态未清理",
    );
}

#[test]
fn merge_requeues_against_cloud_version() {
    let home = temp();
    let mut desktop = open(home.path());
    let saved = succeeded(desktop.save(&RECEIPT, "本地稿"), "保存本地稿");
    let key = &pending(&saved).key;
    succeeded(
        desktop.conflict(&RECEIPT, key, note(8, "云端稿")),
        "保存冲突",
    );
    let merged = succeeded(desktop.merge(&RECEIPT, "合并稿"), "保存人工合并结果");
    let next = pending(&merged);
    same(
        merged.note.clone(),
        note(8, "云端稿"),
        "合并没有更新已知基线",
    );
    same(next.base_version, 8, "合并仍发送旧基线");
    same(next.text.as_str(), "合并稿", "待发操作不是人工合并内容");
    same(merged.conflict.as_ref(), None, "合并后仍持有旧冲突");
    if key == &next.key || next.key.is_empty() {
        panic!(
            "合并后沿用了旧操作键\n期望：新的非空操作键\n实际：{:?}",
            next.key
        );
    }
    rejected(
        desktop.ack(&RECEIPT, key, note(1, "本地稿")),
        "StaleResponse",
        "旧回执不能确认新的合并稿",
    );
    let confirmed = succeeded(
        desktop.ack(&RECEIPT, &next.key, note(9, "合并稿")),
        "确认合并稿的成功回执",
    );
    same(
        confirmed.note,
        note(9, "合并稿"),
        "合并的回执未更新最终版本",
    );
    same(confirmed.pending, None, "合并得到成功回执后仍待发");
}
