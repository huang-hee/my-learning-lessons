package com.mll.lesson;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;
import javax.tools.ToolProvider;

/** 把一个目录里的插件源码编译成 .class，相当于替你运行 javac。 */
public final class PluginCompiler {
    private PluginCompiler() {}

    public static void compile(Path sources, Path output) throws IOException {
        Files.createDirectories(output);
        String classPath = Path.of("target", "classes").toString();
        List<String> args =
                new ArrayList<>(List.of("-proc:none", "-cp", classPath, "-d", output.toString()));
        try (Stream<Path> files = Files.walk(sources)) {
            files.map(Path::toString).filter(file -> file.endsWith(".java")).forEach(args::add);
        }
        var javac = ToolProvider.getSystemJavaCompiler();
        int code = javac.run(null, null, null, args.toArray(String[]::new));
        if (code != 0) throw new IOException("插件编译失败：" + sources);
    }
}
