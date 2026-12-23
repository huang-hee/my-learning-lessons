package com.mll.lesson;

import java.nio.file.Path;
import java.util.ArrayDeque;
import java.util.Deque;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/** 管理装好的工具：安装、调用、换版本、卸载。 */
public final class ToolRegistry {
    /** recentOutputs 最多返回这么多条。 */
    static final int KEEP = 100;

    // region fields
    private final Map<String, Tool> tools = new HashMap<>();
    private final Map<Tool, Integer> calls = new HashMap<>();
    private final Deque<String> outputs = new ArrayDeque<>();
    // endregion fields

    // region install
    /** 用一个新的类加载器装上工具；同名的旧工具被换掉。 */
    public void install(String name, Path dir, String className)
            throws ReflectiveOperationException {
        var loader = new PluginClassLoader(name, dir, ToolRegistry.class.getClassLoader());
        Class<?> type = loader.loadClass(className);
        Tool tool = (Tool) type.getDeclaredConstructor().newInstance();
        uninstall(name);
        tools.put(name, tool);
    }
    // endregion install

    // region call
    /** 调用工具，记下次数和输出。 */
    public String call(String name, String input) {
        Tool tool = tools.get(name);
        if (tool == null) throw new IllegalArgumentException("没有安装工具 " + name);
        Thread thread = Thread.currentThread();
        ClassLoader before = thread.getContextClassLoader();
        thread.setContextClassLoader(tool.getClass().getClassLoader());
        String output;
        try {
            output = tool.run(input);
        } finally {
            thread.setContextClassLoader(before);
        }
        calls.merge(tool, 1, Integer::sum);
        remember(output);
        return output;
    }
    // endregion call

    // region remember
    private void remember(String output) {
        outputs.addLast(output);
        if (outputs.size() > KEEP) outputs.removeFirst();
    }
    // endregion remember

    /** 现在装着的这个版本被调用了几次。 */
    public int callsOf(String name) {
        return calls.getOrDefault(tools.get(name), 0);
    }

    /** 装着的工具用的是哪个类加载器，测试里用。 */
    ClassLoader loaderOf(String name) {
        return tools.get(name).getClass().getClassLoader();
    }

    // region recent
    /** 最近的输出，最多 KEEP 条，旧的在前。 */
    public List<String> recentOutputs() {
        return List.copyOf(outputs);
    }
    // endregion recent

    // region uninstall
    /** 卸载工具；没有装过就什么都不做。 */
    public void uninstall(String name) {
        Tool removed = tools.remove(name);
        calls.remove(removed);
    }
    // endregion uninstall
}
