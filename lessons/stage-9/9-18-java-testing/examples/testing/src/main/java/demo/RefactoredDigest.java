package demo;

import java.util.List;
import java.util.stream.Collectors;

/** 发出去的邮件一字不差，只是一次把标题查回来。 */
public class RefactoredDigest extends Digest {
    private final Titles titles;
    private final Mailer mailer;

    public RefactoredDigest(Titles titles, Mailer mailer) {
        super(titles, mailer);
        this.titles = titles;
        this.mailer = mailer;
    }

    // region send
    @Override
    public void send(String userId, List<String> sessionIds) {
        var found = titles.findAll(sessionIds);
        String body = sessionIds.stream()
                .map(found::get)
                .collect(Collectors.joining("、"));
        mailer.send(userId, "今天完成了 " + sessionIds.size() + " 件：" + body);
    }
    // endregion send
}
