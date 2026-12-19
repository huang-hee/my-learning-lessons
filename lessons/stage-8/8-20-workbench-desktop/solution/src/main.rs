use std::{fs, path::PathBuf};

use workbench_desktop_core::{
    Answer, Desktop, Error, FileStore, Notice, Notifier, ReportDraft, ask_policy,
};

struct QuietNotice;
impl Notifier for QuietNotice {
    fn report_saved(&self) -> Notice {
        Notice::Unavailable
    }
}

struct Scratch(PathBuf);
impl Scratch {
    fn create() -> std::io::Result<Self> {
        let nonce = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos();
        let root =
            std::env::temp_dir().join(format!("mll-workbench-{}-{nonce}", std::process::id()));
        fs::create_dir(&root)?;
        Ok(Self(root))
    }
}
impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn check_policies() {
    println!("第一幕｜离线查同一份制度的两个版本");
    for question in ["过夜能报多少？", "过夜能报多少？v1"] {
        match ask_policy("travel", question) {
            Ok(Answer::Answered { answer, citations }) => {
                let citation = &citations[0];
                println!(
                    "{} / {} v{}：{}",
                    citation.library, citation.doc_id, citation.version, answer
                );
            }
            Ok(Answer::Refused { reason }) => println!("拒绝回答：{reason}"),
            Err(error) => println!("{error}"),
        }
    }
}

fn save_and_reopen(root: PathBuf) -> Result<(), Error> {
    let mut app = Desktop::new(FileStore::new(root.clone()), QuietNotice);
    let id = app.prepare(
        "save_report",
        ReportDraft {
            title: "差旅核对".into(),
            body: "住宿每晚最高报销 650 元。".into(),
        },
    )?;
    println!("批准前报告数：{}", app.reports()?.len());
    let receipt = app.confirm(&id)?;
    println!(
        "批准后：{}；通知：{:?}",
        receipt.report.title, receipt.notice
    );
    drop(app);
    let reopened = Desktop::new(FileStore::new(root), QuietNotice);
    println!("重新打开报告：{}", reopened.reports()?[0].body);
    Ok(())
}

fn main() -> std::io::Result<()> {
    check_policies();
    println!("第二幕｜批准后保存，重开应用再读");
    let scratch = Scratch::create()?;
    if let Err(error) = save_and_reopen(scratch.0.join("reports")) {
        println!("{error}");
    }
    Ok(())
}
