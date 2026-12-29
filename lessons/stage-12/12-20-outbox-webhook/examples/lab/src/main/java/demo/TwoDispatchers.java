package demo;

import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CountDownLatch;

/** 两个投递器同时工作，各发了几条。 */
public final class TwoDispatchers {
    private interface Pick {
        /** 挑一条要发的，没有就返回 null。 */
        String next(Store store, long now) throws SQLException;
    }

    // #region look
    /** 只看不领：发完才改状态，发送的这段时间里别人也看得到它。 */
    static String look(Store store, long now) throws SQLException {
        try (var db = store.open(); var query = db.createStatement();
                var row = query.executeQuery("SELECT event_id FROM outbox WHERE status = 'pending' AND next_at <= "
                        + now + " ORDER BY event_id LIMIT 1")) {
            return row.next() ? row.getString(1) : null;
        }
    }
    // #endregion look

    // #region claim
    /** 挑的同时把下次时间推到 30 秒后，别人这段时间里看不到它。 */
    static String claim(Store store, long now) throws SQLException {
        try (var db = store.open(); var update = db.createStatement();
                var row = update.executeQuery("UPDATE outbox SET next_at = " + (now + 30)
                        + " WHERE event_id = (SELECT event_id FROM outbox WHERE status = 'pending' AND next_at <= "
                        + now + " ORDER BY event_id LIMIT 1) RETURNING event_id")) {
            return row.next() ? row.getString(1) : null;
        }
    }
    // #endregion claim

    private static void race(String name, Pick pick) throws Exception {
        try (var store = new Store()) {
            try (var db = store.open()) {
                Store.run(db, "INSERT INTO outbox (event_id, next_at) VALUES ('evt-1', 0), ('evt-2', 0)");
            }
            List<String> sent = new ArrayList<>();
            var bothPicked = new CountDownLatch(2);
            Thread[] workers = new Thread[2];
            for (int i = 0; i < workers.length; i++) {
                String worker = "投递器 " + (i + 1);
                workers[i] = Thread.ofPlatform().start(() -> {
                    try {
                        String event = pick.next(store, 0);
                        // 两个都挑好了再发，相当于请求要花一点时间
                        bothPicked.countDown();
                        bothPicked.await();
                        synchronized (sent) {
                            sent.add(worker + " 发 " + event);
                        }
                    } catch (SQLException | InterruptedException error) {
                        throw new IllegalStateException(error);
                    }
                });
            }
            for (Thread worker : workers) worker.join();
            sent.sort(null);
            // 两个投递器谁领到第一条不一定，只看有没有重复
            long distinct = sent.stream().map(line -> line.substring(line.indexOf("发"))).distinct().count();
            System.out.println(name + "：两个投递器发了 " + sent.size() + " 次，一共 " + distinct + " 个事件");
        }
    }

    // #region lease
    private static void lease() throws Exception {
        try (var store = new Store()) {
            try (var db = store.open()) {
                Store.run(db, "INSERT INTO outbox (event_id, next_at) VALUES ('evt-1', 0)");
            }
            System.out.println("第 0 秒，投递器 1 领到 " + claim(store, 0) + "，然后进程被杀掉");
            System.out.println("第 10 秒，投递器 2 领到 " + claim(store, 10));
            System.out.println("第 30 秒，投递器 2 领到 " + claim(store, 30));
        }
    }
    // #endregion lease

    public static void main(String[] args) throws Exception {
        race("只看不领", TwoDispatchers::look);
        race("先领再发", TwoDispatchers::claim);
        lease();
    }
}
