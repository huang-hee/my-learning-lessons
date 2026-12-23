package demo;

import static org.mockito.Mockito.inOrder;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoMoreInteractions;
import static org.mockito.Mockito.when;

import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;

class OverMockedTest {
    // region over
    @Test
    @DisplayName("先查 s1，再查 s2，再发邮件")
    void callsInOrder() {
        Titles titles = mock(Titles.class);
        Mailer mailer = mock(Mailer.class);
        when(titles.find("s1")).thenReturn("写周报");
        when(titles.find("s2")).thenReturn("订机票");

        Digests.of(titles, mailer).send("ada", List.of("s1", "s2"));

        var order = inOrder(titles, mailer);
        order.verify(titles).find("s1");
        order.verify(titles).find("s2");
        order.verify(mailer).send("ada", "今天完成了 2 件：写周报、订机票");
        verifyNoMoreInteractions(titles, mailer);
    }
    // endregion over
}
