//! 模拟一个逐段返回文字的模型：一段一段发进通道，接收方离开就停。

use std::time::Duration;

use tokio::sync::mpsc;

use crate::policy::PolicyDocument;

pub trait Drafter: Send + Sync + 'static {
    /// 返回接收端。所有段发完后通道关闭；丢掉接收端，生成随之停止。
    fn draft(&self, policy: &PolicyDocument) -> mpsc::Receiver<String>;
}

/// 按固定模板写说明，每隔一小段时间送出几个字。
pub struct TemplateDrafter {
    pub pause: Duration,
}

impl Drafter for TemplateDrafter {
    // region draft
    fn draft(&self, policy: &PolicyDocument) -> mpsc::Receiver<String> {
        let answer = format!(
            "根据差旅报销制度第 {} 版：{}超出部分需要自行承担，特殊情况请先申请。",
            policy.version,
            policy.text.trim()
        );
        let pause = self.pause;
        // 最多攒 4 段，页面来不及收时生成方会停下来等
        let (sender, receiver) = mpsc::channel(4);
        tauri::async_runtime::spawn(async move {
            let characters: Vec<char> = answer.chars().collect();
            for piece in characters.chunks(6) {
                tokio::time::sleep(pause).await;
                if sender.send(piece.iter().collect()).await.is_err() {
                    return;
                }
            }
        });
        receiver
    }
    // endregion draft
}
