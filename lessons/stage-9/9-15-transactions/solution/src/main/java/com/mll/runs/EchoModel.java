package com.mll.runs;

import org.springframework.stereotype.Component;

/** 示例用的假模型：问「长文」时回复 3000 个字，其余的复述一遍。 */
@Component
class EchoModel implements ModelClient {
    @Override
    public String reply(String question) {
        return question.equals("长文") ? "字".repeat(3000) : "你说的是：" + question;
    }
}
