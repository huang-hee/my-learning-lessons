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
import org.springframework.context.event.EventListener;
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
    @EventListener
    public void onCreated(RunCreated event) {
        // TODO 第 4 步：在 threads 里执行 execute(event.runId())。注意方法上的注解：要等任务提交之后才执行。
    }

    private void execute(String runId) {
        // TODO 第 4 步：用 activeRuns 登记，events.start 返回 true 才执行 runSteps，最后一定要 leave。
        // 出了任何异常都调用 fail，不能让任务停在 running。
        throw Todo.unfinished(4, "RunExecutor.execute");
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
        // TODO 第 4 步：最多 MAX_STEPS 次：incrementSteps → requestModel → 没有工具调用就 finish(Completed) 并返回；
        // 有的话把回复和每个工具的结果接到 conversation 后面，进入下一步。超过次数是 max_steps_exceeded。
        throw Todo.unfinished(4, "RunExecutor.runSteps");
    }

    /** 会话里此前的用户输入和模型回复，含本任务的输入。以前的工具调用不带，取消时它可能没有结果。 */
    private List<ChatMessage> conversationOf(Run run) {
        // TODO 第 4 步：取会话里的 user、assistant 消息，转成 ChatMessage。
        throw Todo.unfinished(4, "RunExecutor.conversationOf");
    }
    // endregion 执行循环

    // region 一次模型请求
    /** 文字边到达边写入 message.delta；读完后把整段文字存为一条 assistant 消息。 */
    private ModelReply requestModel(Run run, List<ChatMessage> conversation) throws Exception {
        // TODO 第 4 步：用 Deadline.callWithin 限制 chat.stream 的总时长，超时是 llm_timeout。
        // 每段文字写一个 message.delta；读完后文字不为空时调用 journal.replied。
        throw Todo.unfinished(4, "RunExecutor.requestModel");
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
        // TODO 第 4 步：把 runs.unfinishedIds() 里的任务都改成 failed，错误码 server_restarted。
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
