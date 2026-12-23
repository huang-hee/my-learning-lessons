package com.mll.bridge;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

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

    public boolean dispatchNext() {
        if (breaker.allows()) {
            boolean probe = breaker.probing();
            var claimed = outbox.claim(clock.instant(), clock.instant().plusSeconds(60), breaker.lastFailed());
            claimed.ifPresent(one -> attempt(one, probe));
            return claimed.isPresent();
        }
        return false;
    }

    private void attempt(Outbox.Delivery one, boolean probe) {
        if (one.failures() > settings.maxFailures()) {
            recorder.dead(one, "领走几次都没有结局");
            return;
        }
        // 自己的代码抛异常时不接，和进程退出一样由领取时记的那一次来数
        try {
            EnterpriseUpdate receipt = enterprise.submit(one);
            breaker.succeeded();
            recorder.delivered(one, receipt);
        } catch (EnterpriseException e) {
            switch (e.kind()) {
                case REFUSED -> {
                    breaker.succeeded();
                    recorder.dead(one, e.getMessage());
                }
                case DENIED -> {
                    if (!breaker.waitingForKey()) recorder.keyRejected(one, e.getMessage());
                    later(one, one.failures() - 1, e);
                    breaker.keyRejected();
                }
                case UNAVAILABLE -> {
                    later(one, one.failures() - 1, e);
                    if (e.retryAfter().isPositive()) breaker.pause(e.retryAfter());
                    else breaker.failed();
                }
                case FAILED -> {
                    later(one, probe ? one.failures() - 1 : one.failures(), e);
                    breaker.failed();
                }
            }
        }
    }

    private void later(Outbox.Delivery one, int failures, EnterpriseException e) {
        var kept = new Outbox.Delivery(one.id(), one.eventId(), one.approvalId(), one.payload(), one.attempt(),
                failures, one.createdAt());
        boolean old = Duration.between(one.createdAt(), clock.instant()).compareTo(settings.giveUpAfter()) > 0;
        if (old || failures >= settings.maxFailures()) {
            recorder.dead(kept, e.getMessage());
        } else {
            long wait = settings.retryDelay().toMillis();
            for (int i = 1; i < one.attempt() && wait < settings.breakerOpen().toMillis(); i++) wait *= 2;
            wait = Math.min(wait, settings.breakerOpen().toMillis());
            outbox.retryAt(kept, clock.instant().plusMillis(wait), e.getMessage());
        }
    }
}
