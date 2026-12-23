package demo;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;

class HelloTest {
    @Test
    void greetsByName() {
        assertEquals("你好，Maven", Hello.greet("Maven"));
    }
}
