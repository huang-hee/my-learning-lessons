package com.mll.agentcore.web;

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
        write(out, "retry: 1000\n\n");
        out.flush();
        long sent = cursor;
        while (!subscription.stopped()) {
            List<RunEvent> page = events.listAfter(runId, sent, PAGE_SIZE);
            for (RunEvent event : page) {
                // 客户端读得慢时阻塞在这里，不会继续查库；一直不读，Tomcat 会按写超时断开连接
                write(out, "id: " + event.seq() + "\nevent: " + event.type()
                        + "\ndata: " + json.write(event) + "\n\n");
                sent = event.seq();
                if (event.terminal()) {
                    return;
                }
            }
            out.flush();
            // 一页装满说明后面可能还有，接着读，不用等通知
            if (page.size() < PAGE_SIZE && !subscription.await(settings.heartbeat())) {
                // 空闲时发一行注释，免得中间的代理把连接当成死的
                write(out, ": ping\n\n");
            }
        }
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
        Run run = runs.find(runId, owner).orElseThrow(() -> ApiException.notFound("任务"));
        String raw = lastEventId != null ? lastEventId : after != null ? after : "0";
        OptionalLong cursor = Numbers.parse(raw, 0, run.lastSeq());
        if (cursor.isEmpty()) {
            throw new ApiException(HttpStatus.BAD_REQUEST, "invalid_cursor",
                    "游标不合法：" + raw + "（当前最后序号 " + run.lastSeq() + "）");
        }
        boolean nothingLeft = run.status().terminal() && cursor.getAsLong() == run.lastSeq();
        return nothingLeft ? OptionalLong.empty() : cursor;
    }
    // endregion 续传游标

    private static void write(OutputStream out, String text) throws IOException {
        out.write(text.getBytes(StandardCharsets.UTF_8));
    }
}
