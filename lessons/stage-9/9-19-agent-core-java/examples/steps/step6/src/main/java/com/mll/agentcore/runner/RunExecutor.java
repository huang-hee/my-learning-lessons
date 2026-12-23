package com.mll.agentcore.runner;

import com.mll.agentcore.Todo;
import com.mll.agentcore.config.Settings;
import com.mll.agentcore.domain.EventData;
import com.mll.agentcore.domain.Ids;
import com.mll.agentcore.domain.Run;
import com.mll.agentcore.domain.RunError;
import com.mll.agentcore.domain.RunOutcome;
import com.mll.agentcore.domain.Timestamps;
import com.mll.agentcore.events.RunEvents;
import com.mll.agentcore.llm.ChatClient;
import com.mll.agentcore.llm.ChatMessage;
import com.mll.agentcore.llm.ModelException;
import com.mll.agentcore.llm.ModelReply.ModelToolCall;
import com.mll.agentcore.llm.ModelReply;
import com.mll.agentcore.runner.ActiveRuns.ActiveRun;
import com.mll.agentcore.store.MessageStore;
import com.mll.agentcore.store.RunStore;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.SmartLifecycle;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;

/** 在后台执行任务：请求模型 → 执行工具 → 再请求模型，直到得到最终回复。 */
@Component
public class RunExecutor implements SmartLifecycle {

    /** 任务已经提交到数据库，可以开始执行。 */
    public record RunCreated(String runId) {}

    /** 一次模型请求算一步，单个任务最多 8 步，防止模型反复调用工具停不下来。 */
    private static final int MAX_STEPS = 8;

    private static final Logger log = LoggerFactory.getLogger(RunExecutor.class);

    private final RunStore runs;
    private final MessageStore messages;
    private final RunEvents events;
    private final RunJournal journal;
    private final ToolCallRunner toolCalls;
    private final ActiveRuns activeRuns;
    private final ChatClient chat;
    private final Settings settings;
    private final ExecutorService threads = Executors.newVirtualThreadPerTaskExecutor();
    private volatile boolean running;

    public RunExecutor(
            RunStore runs,
            MessageStore messages,
            RunEvents events,
            RunJournal journal,
            ToolCallRunner toolCalls,
            ActiveRuns activeRuns,
            ChatClient chat,
            Settings settings) {
        this.runs = runs;
        this.messages = messages;
        this.events = events;
        this.journal = journal;
        this.toolCalls = toolCalls;
        this.activeRuns = activeRuns;
        this.chat = chat;
        this.settings = settings;
    }

    // region 启动任务
    /** 创建任务的事务提交之后才触发：早一步的话，这个线程可能还查不到任务。 */
    @TransactionalEventListener
    public void onCreated(RunCreated event) {
        threads.execute(() -> execute(event.runId()));
    }

    private void execute(String runId) {
        ActiveRun active = activeRuns.enter(runId);
        try {
            // 开始之前就被取消时，任务不再执行
            if (events.start(runId)) {
                runSteps(active, runs.get(runId));
            }
        } catch (Throwable error) {
            // 被叫停时，取消接口已经写好终态（或者服务正在退出、留给下次启动处理），这里安静地结束。
            // 捕获 Throwable：漏掉 Error 的话，任务会永远停在 running，会话一直 session_busy
            if (!active.stopped()) {
                fail(runId, error);
            }
        } finally {
            activeRuns.leave(runId);
        }
    }

    private void fail(String runId, Throwable error) {
        RunError reason;
        if (error instanceof ModelException e) {
            log.warn("任务 {} 的模型请求失败", runId, e);
            reason = e.error();
        } else if (error instanceof Todo) {
            reason = new RunError("internal_error", error.getMessage());
        } else {
            log.error("任务 {} 执行时出现未预期的错误", runId, error);
            reason = new RunError("internal_error", "服务内部错误");
        }
        events.finish(runId, new RunOutcome.Failed(reason));
    }
    // endregion 启动任务

    // region 执行循环
    private void runSteps(ActiveRun active, Run run) throws Exception {
        List<ChatMessage> conversation = conversationOf(run);
        for (int step = 1; step <= MAX_STEPS; step++) {
            if (!runs.incrementSteps(run.id(), Timestamps.now())) {
                return;
            }
            ModelReply reply = requestModel(run, conversation);
            if (reply.toolCalls().isEmpty()) {
                events.finish(run.id(),
                        new RunOutcome.Completed(reply.content(), reply.truncated()));
                return;
            }

            conversation.add(ChatMessage.assistant(reply));
            // 逐个处理：前一个有结果后才处理下一个
            for (ModelToolCall call : reply.toolCalls()) {
                Optional<String> result = toolCalls.run(active, run, call);
                if (result.isEmpty()) {
                    return;
                }
                conversation.add(ChatMessage.toolResult(call.id(), result.get()));
            }
        }
        events.finish(run.id(), new RunOutcome.Failed(new RunError(
                "max_steps_exceeded", "超过 " + MAX_STEPS + " 步仍未得到最终回复")));
    }

    /** 会话里此前的用户输入和模型回复，含本任务的输入。以前的工具调用不带，取消时它可能没有结果。 */
    private List<ChatMessage> conversationOf(Run run) {
        List<ChatMessage> conversation = new ArrayList<>();
        messages.list(run.sessionId()).stream()
                .filter(message -> !message.role().equals("tool"))
                .forEach(message -> conversation.add(
                        ChatMessage.of(message.role(), message.content())));
        return conversation;
    }
    // endregion 执行循环

    // region 一次模型请求
    /** 文字边到达边写入 message.delta；读完后把整段文字存为一条 assistant 消息。 */
    private ModelReply requestModel(Run run, List<ChatMessage> conversation) throws Exception {
        String messageId = Ids.next("msg");
        ModelReply reply;
        try {
            // HttpRequest 自带的 timeout 只管到收到响应头，读流的时间不算，所以在外面限总时长
            reply = Deadline.callWithin(settings.llm().timeout(), () -> chat.stream(
                    conversation,
                    text -> events.append(run.id(), new EventData.MessageDelta(messageId, text))));
        } catch (TimeoutException e) {
            throw new ModelException("llm_timeout",
                    "模型请求超过 " + settings.llm().timeout().toMillis() + " 毫秒", e);
        }
        if (!reply.content().isEmpty()) {
            journal.replied(run, messageId, reply.content());
        }
        return reply;
    }
    // endregion 一次模型请求

    // region 启动时恢复与停机
    /** phase 比 Tomcat 小：启动时先恢复、再开始监听；停机时先停 Tomcat、再停执行器。 */
    @Override
    public int getPhase() {
        return 0;
    }

    /** 上次退出时没结束的任务，执行进度只在内存里，已经丢了，统一改为失败。 */
    @Override
    public void start() {
        List<String> unfinished = runs.unfinishedIds();
        for (String runId : unfinished) {
            events.finish(runId, new RunOutcome.Failed(
                    new RunError("server_restarted", "服务在任务结束前重启，任务已中止")));
        }
        if (!unfinished.isEmpty()) {
            log.info("上次退出时有 {} 个任务未结束，已标记为 server_restarted", unfinished.size());
        }
        running = true;
    }

    /** 让执行线程都停下再返回：之后 Spring 会关闭数据库连接，不能还有人在写。 */
    @Override
    public void stop() {
        running = false;
        activeRuns.stopAll();
        threads.shutdown();
        try {
            if (!threads.awaitTermination(1, TimeUnit.SECONDS)) {
                log.warn("有任务在 1 秒内没有停下");
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }

    @Override
    public boolean isRunning() {
        return running;
    }
    // endregion 启动时恢复与停机
}
