package demo;

import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

// region lifecycle
class LifecycleTest {
    private final List<String> steps = new ArrayList<>();

    @BeforeAll
    static void once() {
        System.out.println("BeforeAll，整个类一次");
    }

    @BeforeEach
    void before() {
        steps.add("准备");
        System.out.println("  BeforeEach，实例 " + number());
    }

    @Test
    void one() {
        steps.add("第一条测试");
        System.out.println("    " + steps);
    }

    @Test
    void two() {
        steps.add("第二条测试");
        System.out.println("    " + steps);
    }
    // endregion lifecycle

    private static int first;

    private String number() {
        return hashCode() == first ? "一" : "二";
    }

    LifecycleTest() {
        if (first == 0) first = hashCode();
    }

    @AfterEach
    void after() {
        System.out.println("  AfterEach");
    }

    @AfterAll
    static void end() {
        System.out.println("AfterAll，整个类一次");
    }
}
