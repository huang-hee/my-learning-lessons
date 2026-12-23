package com.mll.agentcore.events;

import com.mll.agentcore.Todo;
import com.mll.agentcore.domain.EventData;
import com.mll.agentcore.domain.RunOutcome;
import com.mll.agentcore.domain.RunStatus;
import com.mll.agentcore.domain.Timestamps;
import com.mll.agentcore.store.EventStore;
import com.mll.agentcore.store.RunStore;
import com.mll.agentcore.store.ToolCallStore;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * 任务事件的唯一写入口，保证两件事：
 * 先落库再推送（RunAdvanced 在事务提交之后才送到 EventBus）；
 * 任务结束后不再接受任何事件，所以终态事件恰好一个，而且是最后一个。
 *
 * <p>每个方法都是 @Transactional（传播方式 REQUIRED）：单独调用时自己开事务，
 * 在别的 @Transactional 方法里调用时加入外层，一起提交、一起回滚。
 */
@Component
public class RunEvents {

    /** 任务有了新事件。只说明「该去查库了」，不带内容。 */
    public record RunAdvanced(String runId) {}

    private final RunStore runs;
    private final EventStore events;
    private final ToolCallStore toolCalls;
    private final ApplicationEventPublisher publisher;

    public RunEvents(
            RunStore runs,
            EventStore events,
            ToolCallStore toolCalls,
            ApplicationEventPublisher publisher) {
        this.runs = runs;
        this.events = events;
        this.toolCalls = toolCalls;
        this.publisher = publisher;
    }

    // region 追加事件
    /** 追加一个非终态事件。任务已经结束（比如刚被取消）时什么都不写，返回 false。 */
    public boolean append(String runId, EventData data) {
        // TODO 第 3 步：任务已经结束时返回 false；否则调用下面的 insert，返回 true。
        throw Todo.unfinished(3, "RunEvents.append");
    }

    /** queued → running 并写入 run.started；任务已经被取消时返回 false，执行器不再继续。 */
    public boolean start(String runId) {
        // TODO 第 3 步：状态从 queued 改成 running，改到了才写 run.started 事件。
        throw Todo.unfinished(3, "RunEvents.start");
    }
    // endregion 追加事件

    // region 写终态
    /** 写入终态和终态事件；任务已经结束时返回 false，不写任何东西。 */
    public boolean finish(String runId, RunOutcome outcome) {
        // TODO 第 3 步：runs.finish 返回 false 就什么都不写；否则收尾没有结果的工具调用、写终态事件（outcome.event()）。
        throw Todo.unfinished(3, "RunEvents.finish");
    }
    // endregion 写终态

    private void insert(String runId, EventData data, String now) {
        events.insert(runId, data, now);
        publisher.publishEvent(new RunAdvanced(runId));
    }
}
