package com.mll.lesson;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;

import java.lang.ref.WeakReference;
import java.nio.file.Path;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;

class PluginTest {
    static final Path V1 = Path.of("target", "plugins", "v1");
    static final Path V2 = Path.of("target", "plugins", "v2");
    static final String WEATHER = "com.mll.plugins.Weather";

    static ClassLoader program() {
        return PluginTest.class.getClassLoader();
    }

    @BeforeAll
    static void compilePlugins() throws Exception {
        PluginCompiler.compile(Path.of("plugins", "v1"), V1);
        PluginCompiler.compile(Path.of("plugins", "v2"), V2);
    }

    @Test
    void loadsClassFromPluginDir() throws Exception {
        var loader = new PluginClassLoader("v1", V1, program());
        Tool tool = (Tool) loader.loadClass(WEATHER).getDeclaredConstructor().newInstance();
        assertEquals("上海：晴（v1，第 1 次）", tool.run("上海"));
        assertThrows(ClassNotFoundException.class, () -> loader.loadClass("com.mll.plugins.Nope"));
    }

    // region test-own-first
    @Test
    void usesOwnCopyFirst() throws Exception {
        var loader = new PluginClassLoader("v2", V2, program());
        assertSame(loader, loader.loadClass("com.mll.text.Units").getClassLoader());
        assertSame(Tool.class, loader.loadClass("com.mll.lesson.Tool"));
    }

    // endregion test-own-first

    // region test-context
    @Test
    void setsAndRestoresContextClassLoader() throws Exception {
        ClassLoader before = Thread.currentThread().getContextClassLoader();
        ToolRegistry registry = new ToolRegistry();
        registry.install("probe", V1, "com.mll.plugins.ContextProbe");
        assertEquals("probe", registry.call("probe", "名字"));
        assertThrows(IllegalStateException.class, () -> registry.call("probe", "出错"));
        assertSame(before, Thread.currentThread().getContextClassLoader());
    }

    // endregion test-context

    // region test-collect
    @Test
    void releasesUninstalledPlugin() throws Exception {
        ToolRegistry registry = new ToolRegistry();
        registry.install("weather", V1, WEATHER);
        registry.call("weather", "上海");
        var loader = new WeakReference<>(registry.loaderOf("weather"));
        registry.uninstall("weather");
        for (int i = 0; i < 20 && loader.get() != null; i++) {
            System.gc();
            Thread.sleep(50);
        }
        assertNull(loader.get(), "卸载之后，类加载器还没有被回收");
    }
    // endregion test-collect
}
