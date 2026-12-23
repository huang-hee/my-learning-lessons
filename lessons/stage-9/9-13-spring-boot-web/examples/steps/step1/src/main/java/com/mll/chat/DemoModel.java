package com.mll.chat;

import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/**
 * 演示用的模型：每 300 毫秒给一片文字。
 * 问题里写「连不上」「中途出错」「想很久」，可以看到对应的情况。
 */
@Component
public class DemoModel implements ChatModel {
    private static final Logger log = LoggerFactory.getLogger(DemoModel.class);

    @Override
    public TokenStream open(String question) {
        log.info("收到问题：{}", question);
        if (question.contains("连不上")) {
            throw new ModelException("connect to 10.0.3.7:8000 refused");
        }
        List<String> tokens =
                List.of("流式", "回复", "是", "一片", "一片", "发", "出来", "的。\n\n", "这是", "第二段。");
        return new DemoStream(question, tokens);
    }

    private static final class DemoStream implements TokenStream {
        private final String question;
        private final List<String> tokens;
        private final CountDownLatch closed = new CountDownLatch(1);
        private int sent = 0;

        DemoStream(String question, List<String> tokens) {
            this.question = question;
            this.tokens = tokens;
        }

        @Override
        public String next() {
            waitMillis(sent == 2 && question.contains("想很久") ? 60_000 : 300);
            if (sent == 3 && question.contains("中途出错")) {
                throw new ModelException("upstream reset by 10.0.3.7:8000");
            }
            return sent == tokens.size() ? null : tokens.get(sent++);
        }

        private void waitMillis(long millis) {
            try {
                if (closed.await(millis, TimeUnit.MILLISECONDS)) {
                    throw new ModelException("已经关闭");
                }
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new ModelException("等待时被中断");
            }
        }

        @Override
        public void close() {
            if (closed.getCount() == 0) {
                return;
            }
            closed.countDown();
            log.info("停止生成，共生成 {} 片", sent);
        }
    }
}
