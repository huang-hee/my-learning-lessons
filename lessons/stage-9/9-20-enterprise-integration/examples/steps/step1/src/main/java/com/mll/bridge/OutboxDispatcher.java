package com.mll.bridge;

// region imports
import com.mll.bridge.EnterpriseException.Kind;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;
// endregion imports

/** 把发件箱里的事件一个一个发给企业系统。 */
@Component
public class OutboxDispatcher {
    private static final Logger log = LoggerFactory.getLogger(OutboxDispatcher.class);

    private final Outbox outbox;
    private final EnterpriseClient enterprise;
    private final CircuitBreaker breaker;
    private final DeliveryRecorder recorder;
    private final BridgeProperties.Enterprise settings;
    private final Clock clock;

    OutboxDispatcher(
            Outbox outbox,
            EnterpriseClient enterprise,
            CircuitBreaker breaker,
            DeliveryRecorder recorder,
            BridgeProperties settings,
            Clock clock) {
        this.outbox = outbox;
        this.enterprise = enterprise;
        this.breaker = breaker;
        this.recorder = recorder;
        this.settings = settings.enterprise();
        this.clock = clock;
    }

    /** 发送一个到期的事件。没有可发的、或者熔断器断开时返回 false。这个方法不能有事务。 */
    public boolean dispatchNext() {
        // TODO 第 3 步：看熔断器，领一个事件，发送，记下结局
        return false;
    }

    // TODO 第 3 步：调用一次；是哪种失败，都要告诉熔断器

    // TODO 第 3 步：失败以后，决定计不计次数，再试还是进死信
}
