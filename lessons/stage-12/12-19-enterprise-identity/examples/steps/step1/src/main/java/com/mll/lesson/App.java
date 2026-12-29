package com.mll.lesson;

import java.io.IOException;
import java.net.http.HttpClient;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Set;

/** 示例程序：和本机的模拟企业走一遍。已经写好。 */
public final class App {
    private static final Scope OWNER = new Scope("travel", "lin", "shanghai");
    private static final Scope COLLEAGUE = new Scope("travel", "wang", "shanghai");
    private static final Registration TRAVEL = new Registration("travel-app", "travel-demo-secret");
    private static final Command ISSUE = new Command("incidents", ResourceKind.ISSUE, "WO-1001",
            new Content("上海住宿超标复核", "每晚 680 元，超过上限 30 元，请补充说明。"));
    private static final Command CONTACT = new Command("incidents", ResourceKind.CRM_CONTACT, "CONTACT-7",
            new Content("运营部差旅联系人", "待复核"));

    /** 可以拨动的时钟，用来看令牌到期，不必真的等。 */
    private static final class DemoClock extends Clock {
        private Instant now = Instant.parse("2026-01-01T00:00:00Z");

        void advance(Duration by) {
            now = now.plus(by);
        }

        @Override
        public Instant instant() {
            return now;
        }

        @Override
        public ZoneOffset getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(java.time.ZoneId zone) {
            return this;
        }
    }

    private interface Act {
        void play() throws IOException, InterruptedException;
    }

    public static void main(String[] args) throws Exception {
        try (var enterprise = new SimulatedEnterprise(Map.of(TRAVEL.clientId(), TRAVEL.clientSecret()));
                var http = HttpClient.newBuilder().proxy(HttpClient.Builder.NO_PROXY).build()) {
            var clock = new DemoClock();
            var tokens = new TokenClient(enterprise.baseUrl().resolve("/oauth/token"), http, clock);
            var client = new EnterpriseClient(enterprise.baseUrl(), http, tokens);
            var service = new ConnectorService(
                    Set.of(new Grant(OWNER, "incidents", ResourceKind.ISSUE),
                            new Grant(OWNER, "incidents", ResourceKind.CRM_CONTACT)),
                    Map.of(new ConnectorKey("travel", "incidents"), TRAVEL), client);

            act("第 1 幕　用应用凭据换一张令牌", enterprise, () -> {
                AccessToken token = tokens.exchange(TRAVEL, "issues:write");
                System.out.println("  换到了 " + token);
            });
            act("第 2 幕　取三次令牌，再把时钟拨到到期前 20 秒取一次", enterprise, () -> {
                for (int i = 0; i < 3; i++) tokens.tokenFor(TRAVEL, "issues:write");
                clock.advance(Duration.ofSeconds(280));
                tokens.tokenFor(TRAVEL, "issues:write");
            });
            act("第 3 幕　企业撤销了令牌，再推送一个 CRM 联系人", enterprise, () -> {
                tokens.tokenFor(TRAVEL, "contacts:write");
                enterprise.revokeLatestToken();
                String id = client.create(TRAVEL, CONTACT.kind(), CONTACT.key(OWNER).operationId(), CONTACT.content());
                System.out.println("  " + CONTACT.localId() + " → " + id);
            });
            act("第 4 幕　同事推送，再由小林推送两次、改了说明再推一次", enterprise, () -> {
                System.out.println("  同事：" + service.link(COLLEAGUE, ISSUE).status());
                SyncResult first = service.link(OWNER, ISSUE);
                System.out.println("  小林：" + first.status() + "，" + ISSUE.localId() + " → " + first.mapping().externalId());
                System.out.println("  再推一次：" + service.link(OWNER, ISSUE).status());
                var changed = new Command(ISSUE.connectorId(), ISSUE.kind(), ISSUE.localId(),
                        new Content(ISSUE.content().title(), "改成了另一份说明。"));
                System.out.println("  改了说明：" + service.link(OWNER, changed).status());
                System.out.println("  同事查得到吗：" + service.find(COLLEAGUE, ISSUE.key(OWNER)).isPresent());
            });
            act("第 5 幕　企业系统停机时推送，恢复后再推一次", enterprise, () -> {
                enterprise.failNext(1);
                try {
                    service.link(OWNER, CONTACT);
                } catch (EnterpriseException failure) {
                    System.out.println("  " + failure.getMessage() + "，留下映射了吗："
                            + service.find(OWNER, CONTACT.key(OWNER)).isPresent());
                }
                SyncResult retried = service.link(OWNER, CONTACT);
                System.out.println("  再推一次：" + retried.status() + "，" + CONTACT.localId() + " → "
                        + retried.mapping().externalId());
            });
            System.out.println("企业系统里一共 " + enterprise.createdCount() + " 条");
        }
    }

    /** 演一幕，最后列出企业系统这期间收到了什么。 */
    private static void act(String title, SimulatedEnterprise enterprise, Act act)
            throws IOException, InterruptedException {
        System.out.println(title);
        int before = enterprise.requests().size();
        try {
            act.play();
        } catch (UnsupportedOperationException missing) {
            System.out.println("  （" + missing.getMessage() + "）");
        }
        List<String> all = enterprise.requests();
        all.subList(before, all.size()).forEach(request -> System.out.println("  企业收到：" + request));
    }
}
