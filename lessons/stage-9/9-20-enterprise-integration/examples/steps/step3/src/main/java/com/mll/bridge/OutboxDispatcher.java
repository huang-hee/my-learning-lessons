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

    // region dispatch
    /** 发送一个到期的事件。没有可发的、熔断器断开时返回 false。不能有事务。 */
    public boolean dispatchNext() {
        if (!breaker.allows()) return false;
        boolean probing = breaker.probing();
        Instant now = clock.instant();
        // 留出调用超时加上写库的时间，还没写回结果就当这次的进程已经不在了
        Instant leaseUntil =
                now.plus(settings.timeout()).plus(Duration.ofSeconds(30));
        // 上一次没成功就换一张，别让几张慢的一直占着
        Optional<Outbox.Delivery> next =
                outbox.claim(now, leaseUntil, breaker.lastFailed());
        if (next.isEmpty()) return false;
        Outbox.Delivery delivery = next.get();
        if (delivery.failures() > settings.maxFailures()) {
            recorder.dead(delivery, "没有发送，前几次都没有结局");
        } else {
            send(delivery, probing);
        }
        return true;
    }

    private void send(Outbox.Delivery delivery, boolean probing) {
        EnterpriseUpdate receipt;
        try {
            receipt = submit(delivery);
        } catch (EnterpriseException e) {
            afterFailure(delivery, e, probing);
            tellBreaker(e);
            return;
        }
        breaker.succeeded();
        recorder.delivered(delivery, receipt);
    }
    // endregion dispatch

    // region submit
    /** 我们自己的代码出错，也算这张单没办成。只留类名，说明里可能带着密钥。 */
    private EnterpriseUpdate submit(Outbox.Delivery delivery)
            throws EnterpriseException {
        try {
            return enterprise.submit(delivery);
        } catch (RuntimeException e) {
            throw new EnterpriseException(
                    Kind.FAILED, "程序出错：" + e.getClass().getSimpleName());
        }
    }

    private void tellBreaker(EnterpriseException e) {
        switch (e.kind()) {
            // 拒绝也是一种回答，说明它没有坏
            case REFUSED -> breaker.succeeded();
            case DENIED -> breaker.keyRejected();
            case UNAVAILABLE, FAILED -> {
                if (e.retryAfter().isZero()) breaker.failed();
                else breaker.pause(e.retryAfter());
            }
        }
    }
    // endregion submit

    // region failure
    private void afterFailure(
            Outbox.Delivery sent, EnterpriseException e, boolean probing) {
        log.info("{} 第 {} 次发送失败：{}",
                sent.eventId(), sent.attempt(), e.getMessage());
        // 探测时对方多半还没好，失败了不能算在碰巧轮到的这一张头上
        boolean counts = e.kind() == Kind.FAILED && !probing;
        // 领取时先记了一次，不该计的还回去
        Outbox.Delivery delivery = counts ? sent : sent.forgive();
        Instant now = clock.instant();
        Instant giveUpAt = delivery.createdAt().plus(settings.giveUpAfter());
        if (e.kind() == Kind.REFUSED
                || delivery.failures() >= settings.maxFailures()
                || now.isAfter(giveUpAt)) {
            recorder.dead(delivery, e.getMessage());
            return;
        }
        // 只在刚开始不认的时候记一条，不是每次都记
        if (e.kind() == Kind.DENIED && !breaker.waitingForKey()) {
            recorder.keyRejected(delivery, e.getMessage());
        }
        outbox.retryAt(
                delivery, now.plus(delay(delivery.attempt())), e.getMessage());
    }

    /** 1 倍、2 倍、4 倍……最多 breaker-open，对方恢复以后不用再多等。 */
    private Duration delay(int attempt) {
        Duration delay = settings.retryDelay()
                .multipliedBy(1L << Math.min(attempt - 1, 20));
        return delay.compareTo(settings.breakerOpen()) < 0
                ? delay
                : settings.breakerOpen();
    }
    // endregion failure
}
