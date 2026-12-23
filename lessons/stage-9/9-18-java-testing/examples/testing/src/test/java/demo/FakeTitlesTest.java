package demo;

import static org.assertj.core.api.Assertions.assertThat;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class FakeTitlesTest {
    // region fake
    /** 存在 Map 里的假仓储，两个方法都按约定工作。 */
    record FakeTitles(Map<String, String> rows) implements Titles {
        @Override
        public String find(String sessionId) {
            return rows.get(sessionId);
        }

        @Override
        public Map<String, String> findAll(List<String> sessionIds) {
            var found = new TreeMap<>(rows);
            found.keySet().retainAll(sessionIds);
            return found;
        }
    }

    @Test
    @DisplayName("ada 收到的那封邮件")
    void mail() {
        List<String> sent = new ArrayList<>();
        var titles = new FakeTitles(Map.of("s1", "写周报", "s2", "订机票"));

        Digests.of(titles, (user, text) -> sent.add(user + "：" + text))
                .send("ada", List.of("s1", "s2"));

        assertThat(sent).containsExactly("ada：今天完成了 2 件：写周报、订机票");
    }
    // endregion fake
}
