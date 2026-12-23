package demo;

import java.util.ArrayList;
import java.util.List;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.annotation.Scope;
import org.springframework.stereotype.Component;

/** 单例 Bean 里放可变状态会串数据；原型 Bean 注入单例之后也只有一份。 */
public class Scopes {
    // region shared
    @Component
    static class SharedRunner {
        private String user; // 所有请求共用这一个字段

        String run(String name) throws InterruptedException {
            user = name;
            Thread.sleep(50); // 等模型回答，这时别的请求进来了
            return name + " 的请求，回答发给了 " + user;
        }
    }
    // endregion shared

    // region prototype
    @Component
    @Scope("prototype")
    static class RunLog {
        final List<String> steps = new ArrayList<>();
    }

    @Component
    static class WrongRunner {
        private final RunLog log;

        WrongRunner(RunLog log) {
            this.log = log; // 只在创建 WrongRunner 时注入一次
        }

        List<String> run(String step) {
            log.steps.add(step);
            return log.steps;
        }
    }

    @Component
    static class RightRunner {
        private final ObjectProvider<RunLog> logs;

        RightRunner(ObjectProvider<RunLog> logs) {
            this.logs = logs;
        }

        List<String> run(String step) {
            RunLog log = logs.getObject(); // 每次都向容器要一个新的
            log.steps.add(step);
            return log.steps;
        }
    }
    // endregion prototype

    public static void main(String[] args) throws Exception {
        try (var context =
                new AnnotationConfigApplicationContext(
                        SharedRunner.class, RunLog.class, WrongRunner.class, RightRunner.class)) {
            // region race
            SharedRunner shared = context.getBean(SharedRunner.class);
            Thread first = new Thread(() -> print(shared, "ada"));
            Thread second = new Thread(() -> print(shared, "bob"));
            first.start();
            Thread.sleep(10);
            second.start();
            // endregion race
            first.join();
            second.join();

            // region runs
            WrongRunner wrong = context.getBean(WrongRunner.class);
            wrong.run("运行 1");
            System.out.println("直接注入：" + wrong.run("运行 2"));

            RightRunner right = context.getBean(RightRunner.class);
            right.run("运行 1");
            System.out.println("ObjectProvider：" + right.run("运行 2"));
            // endregion runs
        }
    }

    static void print(SharedRunner runner, String name) {
        try {
            System.out.println(runner.run(name));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
    }
}
