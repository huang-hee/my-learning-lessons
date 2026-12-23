package demo;

import java.util.List;
import java.util.stream.Collectors;

/** 每天给用户发一封汇总邮件。 */
public class Digest {
    private final Titles titles;
    private final Mailer mailer;

    public Digest(Titles titles, Mailer mailer) {
        this.titles = titles;
        this.mailer = mailer;
    }

    // region send
    public void send(String userId, List<String> sessionIds) {
        String body = sessionIds.stream().map(titles::find).collect(Collectors.joining("、"));
        mailer.send(userId, "今天完成了 " + sessionIds.size() + " 件：" + body);
    }
    // endregion send
}
