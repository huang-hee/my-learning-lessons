package com.mll.agentcore.events;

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
    @Transactional
    public boolean append(String runId, EventData data) {
        if (!runs.isUnfinished(runId)) {
            return false;
        }
        insert(runId, data, Timestamps.now());
        return true;
    }

    /** queued → running 并写入 run.started；任务已经被取消时返回 false，执行器不再继续。 */
    @Transactional
    public boolean start(String runId) {
        String now = Timestamps.now();
        if (!runs.changeStatus(runId, RunStatus.QUEUED, RunStatus.RUNNING, now)) {
            return false;
        }
        insert(runId, new EventData.RunStarted(), now);
        return true;
    }
    // endregion 追加事件

    // region 写终态
    /** 写入终态和终态事件；任务已经结束时返回 false，不写任何东西。 */
    @Transactional
    public boolean finish(String runId, RunOutcome outcome) {
        String now = Timestamps.now();
        if (!runs.finish(runId, outcome, now)) {
            return false;
        }
        toolCalls.closeUnfinished(runId, now);
        insert(runId, outcome.event(), now);
        return true;
    }
    // endregion 写终态

    private void insert(String runId, EventData data, String now) {
        events.insert(runId, data, now);
        publisher.publishEvent(new RunAdvanced(runId));
    }
}
