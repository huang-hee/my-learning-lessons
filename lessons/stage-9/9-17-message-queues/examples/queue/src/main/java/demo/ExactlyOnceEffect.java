package demo;

import static demo.Services.JDBC;
import static demo.Services.TX;

/** 「处理过」的记录和业务写入，分开提交和一起提交，死在中间各会怎样。 */
public class ExactlyOnceEffect {
    /** 代替进程退出：后面的代码都不会再执行，已经提交的留着。 */
    private static class ProcessDied extends RuntimeException {}

    // region separate
    /** 做完了再记「处理过」，两次提交。 */
    static void separate(String event, boolean die) {
        if (seen(event)) return;
        addUnread();
        if (die) throw new ProcessDied();
        record(event);
    }
    // endregion separate

    // region together
    /** 放在一个事务里，一次提交。 */
    static void together(String event, boolean die) {
        TX.executeWithoutResult(status -> {
            if (record(event) == 0) return;
            addUnread();
            if (die) throw new ProcessDied();
        });
    }
    // endregion together

    private interface Handler {
        void handle(String event, boolean die);
    }

    public static void main(String[] args) {
        JDBC.sql("create table processed_events (event_id text primary key)").update();
        JDBC.sql("create table inboxes (unread int not null)").update();
        play("分两次提交", ExactlyOnceEffect::separate);
        play("一个事务", ExactlyOnceEffect::together);
    }

    private static void play(String title, Handler handler) {
        JDBC.sql("delete from processed_events").update();
        JDBC.sql("delete from inboxes").update();
        JDBC.sql("insert into inboxes values (0)").update();
        System.out.println(title);
        try {
            handler.handle("e1", true);
        } catch (ProcessDied e) {
            System.out.println("  做到一半进程退出，未读 " + unread());
        }
        handler.handle("e1", false);
        System.out.println("  重新投递一次，未读 " + unread());
        handler.handle("e1", false);
        System.out.println("  再投递一次，未读 " + unread());
    }

    private static boolean seen(String event) {
        return JDBC.sql("select count(*) from processed_events where event_id = ?")
                        .param(event)
                        .query(Long.class)
                        .single()
                > 0;
    }

    private static int record(String event) {
        return JDBC.sql("insert into processed_events values (?) on conflict do nothing")
                .param(event)
                .update();
    }

    private static void addUnread() {
        JDBC.sql("update inboxes set unread = unread + 1").update();
    }

    private static long unread() {
        return JDBC.sql("select unread from inboxes").query(Long.class).single();
    }
}
