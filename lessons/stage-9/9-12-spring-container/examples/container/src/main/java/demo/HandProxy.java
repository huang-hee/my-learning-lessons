package demo;

import java.lang.reflect.InvocationHandler;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;

/** 不用任何框架，用 JDK 自带的动态代理给工具加上耗时日志。 */
public class HandProxy {
    interface Tool {
        String run(String input);
    }

    static class SearchTool implements Tool {
        @Override
        public String run(String input) {
            return "关于 " + input + " 的笔记";
        }
    }

    // region handler
    static class TimingHandler implements InvocationHandler {
        private final Object target;

        TimingHandler(Object target) {
            this.target = target;
        }

        @Override
        public Object invoke(Object proxy, Method method, Object[] args)
                throws Throwable {
            long begin = System.nanoTime();
            try {
                return method.invoke(target, args); // 转给真正的对象
            } catch (InvocationTargetException e) {
                throw e.getCause(); // 反射包了一层，还原成原来的异常
            } finally {
                long micros = (System.nanoTime() - begin) / 1000;
                String name = method.getName();
                System.out.println("[耗时] " + name + " " + micros + " 微秒");
            }
        }
    }
    // endregion handler

    public static void main(String[] args) {
        // region use
        Tool target = new SearchTool();
        Object proxy = Proxy.newProxyInstance(
                Tool.class.getClassLoader(),
                new Class<?>[] {Tool.class}, // 代理要实现的接口
                new TimingHandler(target));
        System.out.println(((Tool) proxy).run("预算"));
        System.out.println("代理的类：" + proxy.getClass().getSimpleName());
        System.out.println("是 Tool：" + (proxy instanceof Tool));
        System.out.println("是 SearchTool：" + (proxy instanceof SearchTool));
        // endregion use
    }
}
