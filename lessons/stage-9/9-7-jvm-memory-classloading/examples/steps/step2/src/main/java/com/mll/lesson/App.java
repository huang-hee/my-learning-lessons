package com.mll.lesson;

import java.nio.file.Path;

public final class App {
    private App() {}

    private static final Path OUTPUT = Path.of("target", "plugins");

    public static void main(String[] args) throws Exception {
        for (String version : new String[] {"v1", "v2"}) {
            PluginCompiler.compile(Path.of("plugins", version), OUTPUT.resolve(version));
        }
        String type = "com.mll.plugins.Weather";
        ToolRegistry registry = new ToolRegistry();
        registry.install("旧版", OUTPUT.resolve("v1"), type);
        registry.install("新版", OUTPUT.resolve("v2"), type);
        System.out.println(registry.call("旧版", "上海"));
        System.out.println(registry.call("旧版", "北京"));
        System.out.println(registry.call("新版", "上海"));

        registry.install("旧版", OUTPUT.resolve("v2"), type);
        System.out.println("把旧版换成 v2 之后：" + registry.call("旧版", "上海"));
        System.out.println();
        System.out.println("反复换版本、反复调用：");
        Stress.run(new ToolRegistry(), 3000);
    }
}
