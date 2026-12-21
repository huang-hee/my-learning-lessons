use std::collections::HashMap;

use lesson_12_22_desktop_sync::{Desktop, Error, LocalState, Note, Pending, Scope};

#[derive(Default)]
struct Cloud {
    note: Note,
    receipts: HashMap<String, (Pending, Note)>,
}

impl Cloud {
    // #region 模拟服务端写入
    fn submit(&mut self, pending: &Pending) -> Result<Note, &'static str> {
        if let Some((original, receipt)) = self.receipts.get(&pending.key) {
            return if original == pending {
                Ok(receipt.clone())
            } else {
                Err("同键参数冲突")
            };
        }
        if pending.base_version != self.note.version {
            return Err("版本冲突");
        }

        self.note = Note {
            version: pending.base_version + 1,
            text: pending.text.clone(),
        };
        self.receipts
            .insert(pending.key.clone(), (pending.clone(), self.note.clone()));
        Ok(self.note.clone())
    }
    // #endregion 模拟服务端写入
}

fn describe(state: &LocalState) -> String {
    let local = match &state.pending {
        Some(pending) => format!("v{} 上的「{}」待发", pending.base_version, pending.text),
        None => String::from("无待发"),
    };
    let cloud = match &state.conflict {
        Some(note) => format!("｜冲突云端 v{}「{}」", note.version, note.text),
        None => String::new(),
    };
    format!(
        "基线 v{}「{}」｜{local}{cloud}",
        state.note.version, state.note.text
    )
}

fn run(home: &std::path::Path) -> Result<(), Error> {
    let scope = Scope {
        workspace_id: "workspace-demo",
        event_id: "evt-demo",
    };
    let mut cloud = Cloud::default();
    let mut desktop = Desktop::open(home)?;

    // #region 离线后重开
    println!("第 1 幕　INC-123 已同步的企业回执，断网后补核对备注");
    let device_id = desktop.device_id()?;
    println!("读缓存：{}", describe(&desktop.read(&scope)?));
    let saved = desktop.save(&scope, "已核对住宿发票")?;
    drop(desktop);
    let mut desktop = Desktop::open(home)?;
    let reopened = desktop.read(&scope)?;
    println!("重开本地库：{}", describe(&reopened));
    println!("设备号沿用：{}", desktop.device_id()? == device_id);
    // #endregion 离线后重开

    // #region 断开后的同键重试
    println!("第 2 幕　服务端已写入，但响应丢了");
    let first = saved.pending.expect("成功保存应返回待发操作");
    let retry = reopened.pending.expect("重开后应恢复待发操作");
    let response = cloud.submit(&first).expect("首次提交应成功");
    let repeated = cloud.submit(&retry).expect("同键重试应成功");
    println!(
        "重试沿用原键：{}｜写入次数：{}｜两次回执都是 v{}",
        retry.key == first.key && response == repeated,
        cloud.receipts.len(),
        repeated.version,
    );
    println!(
        "处理回执：{}",
        describe(&desktop.ack(&scope, &retry.key, repeated)?)
    );
    // #endregion 断开后的同键重试

    // #region 冲突和合并
    println!("第 3 幕　另一台设备先补上审批号");
    let local = desktop.save(&scope, "报销单已对齐")?;
    let pending = local.pending.expect("成功保存应返回待发操作");
    cloud
        .submit(&Pending {
            key: String::from("other-device-save"),
            base_version: pending.base_version,
            text: String::from("审批号 A-18"),
        })
        .expect("另一台设备先保存");
    println!(
        "本机提交：{}",
        cloud.submit(&pending).expect_err("版本已经过期")
    );
    let conflict = desktop.conflict(&scope, &pending.key, cloud.note.clone())?;
    println!("比较两份备注：{}", describe(&conflict));
    let merged = desktop.merge(&scope, "审批号 A-18，报销单已对齐")?;
    let next = merged.pending.expect("合并应返回新待发操作");
    let response = cloud.submit(&next).expect("合并基于当前版本");
    let confirmed = desktop.ack(&scope, &next.key, response)?;
    println!(
        "合并后换新键：{}｜{}",
        pending.key != next.key,
        describe(&confirmed)
    );
    // #endregion 冲突和合并

    Ok(())
}

fn main() {
    let home = tempfile::tempdir().expect("无法创建演示专用临时目录");
    if let Err(error) = run(home.path()) {
        println!("当前实现停在：{error:?}");
    }
}
