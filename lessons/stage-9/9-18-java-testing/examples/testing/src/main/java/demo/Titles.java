package demo;

import java.util.List;
import java.util.Map;

/** 会话标题存在哪里。 */
public interface Titles {
    String find(String sessionId);

    Map<String, String> findAll(List<String> sessionIds);
}
