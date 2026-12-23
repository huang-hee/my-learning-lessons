package com.mll.agentcore.web;

import com.mll.agentcore.Todo;
import com.mll.agentcore.config.Settings;
import com.mll.agentcore.domain.Numbers;
import com.mll.agentcore.domain.Run;
import com.mll.agentcore.domain.RunEvent;
import com.mll.agentcore.events.EventBus;
import com.mll.agentcore.service.ApiException;
import com.mll.agentcore.store.EventStore;
import com.mll.agentcore.store.Json;
import com.mll.agentcore.store.RunStore;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.OptionalLong;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
public class EventStreamController {

    private static final Logger log = LoggerFactory.getLogger(EventStreamController.class);
    /** 一次从数据库读多少个事件。客户端停住不读时，留在内存里的最多就是这么多。 */
    private static final int PAGE_SIZE = 100;

    private final RunStore runs;
    private final EventStore events;
    private final EventBus bus;
    private final Json json;
    private final Settings settings;

    public EventStreamController(
            RunStore runs, EventStore events, EventBus bus, Json json, Settings settings) {
        this.runs = runs;
        this.events = events;
        this.bus = bus;
        this.json = json;
        this.settings = settings;
    }

    // region 事件流接口
    /**
     * 每条连接占一个虚拟线程，从连上一直到断开。
     *
     * <p>先订阅、再查库：反过来的话，在「查完」和「订阅」之间写入的事件没有人通知，
     * 要到下一次通知或心跳再查库时才发得出去。
     */
    @GetMapping("/v1/runs/{runId}/events")
    void stream(
            @AuthenticationPrincipal String owner,
            @PathVariable String runId,
            @RequestHeader(name = "Last-Event-ID", required = false) String lastEventId,
            @RequestParam(required = false) String after,
            HttpServletResponse response) {
        OptionalLong cursor = cursor(owner, runId, lastEventId, after);
        if (cursor.isEmpty()) {
            // 按 SSE 规范，客户端收到 204 就不再重连
            response.setStatus(HttpStatus.NO_CONTENT.value());
            return;
        }
        response.setContentType("text/event-stream;charset=UTF-8");
        // 告诉 nginx 一类的反向代理不要攒着再发
        response.setHeader("X-Accel-Buffering", "no");
        try (EventBus.Subscription subscription = bus.subscribe(runId)) {
            send(runId, cursor.getAsLong(), subscription, response.getOutputStream());
        } catch (IOException e) {
            log.debug("任务 {} 的一条事件流连接断开", runId, e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
    // endregion 事件流接口

    // region 推送循环
    /**
     * 发完库里有的，等通知，再发。补发和实时推送是同一段代码，都按序号从数据库读，
     * 所以两者之间没有衔接处，不会重复也不会漏。
     */
    private void send(
            String runId, long cursor, EventBus.Subscription subscription, OutputStream out)
            throws IOException, InterruptedException {
        // TODO 第 3 步：先发 retry: 1000 和一个空行并 flush。然后循环：从数据库读一页事件、写出去、flush；
        // 写完终态事件就返回；这一页没装满时用 subscription.await 等通知，超时就发 ": ping\n\n"。
        throw Todo.unfinished(3, "EventStreamController.send");
    }
    // endregion 推送循环

    // region 续传游标
    /**
     * 从哪个序号之后开始推送；任务已经结束、也没有更多事件时返回空。
     *
     * <p>Last-Event-ID 优先：SSE 客户端重连时自动带它，
     * 而 after 写在地址里，重连时地址不变，不能反映最新进度。
     *
     * <p>单独成一个方法还有一个原因：Run 里有整段输出，可能有几 MB。写在 stream 里的话，
     * 这个局部变量会跟着连接一直留在内存里。
     */
    private OptionalLong cursor(String owner, String runId, String lastEventId, String after) {
        // TODO 第 7 步：优先用 lastEventId，没有再用 after，都没有是 0。用 Numbers.parse 检查，不合法是 400 invalid_cursor。
        // 任务已经结束、也没有更多事件时返回空。
        if (runs.find(runId, owner).isEmpty()) {
            throw ApiException.notFound("任务");
        }
        if (lastEventId != null || after != null) {
            throw Todo.unfinished(7, "EventStreamController.cursor");
        }
        return OptionalLong.of(0);
    }
    // endregion 续传游标

    private static void write(OutputStream out, String text) throws IOException {
        out.write(text.getBytes(StandardCharsets.UTF_8));
    }
}
