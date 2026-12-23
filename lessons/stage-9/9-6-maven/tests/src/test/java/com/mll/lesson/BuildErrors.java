package com.mll.lesson;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.function.Function;
import java.util.regex.MatchResult;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import mll.lessonkit.Grade;

/**
 * 说明另起的 Maven 为什么没有成功。pom.xml 读不懂、编译错误这些各课都会遇到的，交给 Grade.buildFailed；
 * 这里只处理和这节课的工程有关、要在几份 pom.xml 里找行号，或者原因在判题自己的。
 */
final class BuildErrors {
    /** 学习者看到的工程目录，如 workspace/9.6/notes。 */
    private static final String SHOWN = System.getenv().getOrDefault("MLL_JUDGE_DISPLAY", "") + "notes";
    private static final String EXPECTED = "在 " + SHOWN + " 里运行 mvn package 能成功";
    private static final String VERSIONED = "每个插件都有 <version>";
    private static final Pattern NO_VERSION = Pattern.compile("'build\\.plugins\\.plugin\\.version' for (\\S+) is missing");
    private static final Pattern VERSION_NOT_FOUND = Pattern.compile("Error resolving version for plugin '(\\S+?)'");
    private static final Pattern VAGUE_VERSION = Pattern.compile(
            "'build\\.\\S*plugin\\.version' for (\\S+) must be a valid version but is '(.+?)'\\. @ (?:\\S+, (\\S+pom\\.xml), )?line (\\d+)");
    private static final Pattern END_TAG =
            Pattern.compile("POM (\\S+pom\\.xml): end tag name </(\\S+?)> must be the same as start tag <(\\S+?)> from line (\\d+)");
    private static final Pattern POM_ERROR = Pattern.compile("The project .* has \\d+ errors?|cyclic reference:");
    /** 缺的是某个依赖的父 POM 时，Maven 只说读不到这个依赖的描述，不提离线。 */
    private static final Pattern ABSENT =
            Pattern.compile("(?:artifact (?=\\S+ has not been downloaded)|Failed to read artifact descriptor for )([^\\s:]+(?::[^\\s:]+)+)");

    private BuildErrors() {}

    /** 有声明却没写版本的插件。 */
    static List<String> pluginsWithoutVersion(String log) {
        return groups(NO_VERSION, log);
    }

    /** judgeTools 是判题自己要用、学习者没有写过的坐标，如 org.apache.maven.plugins:maven-help-plugin:3.6.0。 */
    static AssertionError explain(Path project, String log, List<String> judgeTools) throws IOException {
        String text = relative(project, log);

        List<String> vague = distinct(VAGUE_VERSION, text, match -> (match.group(3) == null ? "" : match.group(3) + " 第 " + match.group(4) + " 行：")
                + artifactId(match.group(1)) + " 的版本写成了 " + match.group(2));
        if (!vague.isEmpty()) return Grade.failure("插件的版本要写具体的数字，不能让 Maven 去挑", VERSIONED, String.join("\n", vague));
        Matcher endTag = END_TAG.matcher(text);
        if (endTag.find()) {
            return Grade.failure(
                    "pom.xml 写错了：开始标签和结束标签不一样，XML 区分大小写",
                    "<" + endTag.group(3) + "> 对应 </" + endTag.group(3) + ">",
                    endTag.group(1) + " 第 " + endTag.group(4) + " 行：<" + endTag.group(3) + "> 对应的是 </" + endTag.group(2) + ">");
        }
        List<String> modules = groups(Pattern.compile("Child module (\\S+) of \\S+ does not exist"), text);
        if (!modules.isEmpty()) {
            return Grade.failure(
                    "<modules> 里写的模块没有对应的目录",
                    "<module> 和子目录的名字一样，目录里有 pom.xml",
                    each(modules, path -> {
                        String name = path.substring(path.lastIndexOf('/') + 1);
                        return where(project, "<module>" + name + "</module>", "") + "没有 " + path + "/pom.xml";
                    }));
        }
        List<String> absent = groups(ABSENT, text);
        // 父工程没有下载好时也报在 pom.xml 上，但坐标没有写错
        if (absent.isEmpty() && POM_ERROR.matcher(text).find()) return buildFailed("工程构建没有成功", project, log);

        List<String> unversioned = Stream.concat(groups(NO_VERSION, text).stream(), groups(VERSION_NOT_FOUND, text).stream()).distinct().toList();
        if (!unversioned.isEmpty()) {
            return Grade.failure(
                    "有插件没写版本。判题时不联网，Maven 没法去查最新的版本是多少",
                    VERSIONED,
                    each(unversioned, plugin -> where(project, "<artifactId>" + artifactId(plugin) + "</artifactId>", "") + plugin));
        }
        List<String> undefined = groups(Pattern.compile("(?m)^\\[ERROR].*?\\$\\{([^}\\s]+)}"), text);
        if (!undefined.isEmpty()) {
            return Grade.failure(
                    "pom.xml 用到了没有定义的属性，多半是名字拼错了",
                    "${…} 里的名字和 <properties> 里的一样",
                    each(undefined, property -> where(project, "${" + property + "}", "") + "${" + property + "} 没有定义"));
        }

        if (!absent.isEmpty() && fromJudge(text, absent, judgeTools)) {
            return Grade.failure(
                    "判题需要的工具没有下载完整，原因不在你的代码。连上网络再判一次，判题会自己把缺的补齐",
                    "判题用的 Maven 插件都已经下载好",
                    each(absent, artifact -> "缺少 " + artifact));
        }
        List<String> defaults = defaultPlugins(project, absent);
        if (!defaults.isEmpty()) {
            return Grade.failure(
                    "有插件没写版本，Maven 用了自己默认的，这台机器上还没有下载过",
                    VERSIONED,
                    String.join("\n", defaults));
        }
        if (!absent.isEmpty()) {
            return Grade.failure(
                    "你的工程用到了本地仓库里没有的依赖或插件，判题时不联网。先核对坐标和版本，再在 " + SHOWN + " 里运行一次 mvn package",
                    "依赖都已经下载好",
                    each(absent, artifact -> declaration(project, artifact) + "缺少 " + artifact));
        }
        if (text.contains("NOT allowed from central")) {
            List<String> unknown = groups(Pattern.compile("dependency: (\\S+) \\("), text);
            return Grade.failure(
                    "Maven 去中央仓库找一个依赖，那里没有它的 groupId。是自己的模块，就看 <modules> 里写了它没有；不是，就核对 groupId",
                    EXPECTED,
                    each(unknown, artifact -> declaration(project, artifact) + "找不到 " + artifact));
        }
        List<String> ranges = groups(Pattern.compile("No versions available for (\\S+) within specified range"), text);
        if (!ranges.isEmpty()) {
            return Grade.failure(
                    "依赖的版本写成了区间，每次构建选中的可能不一样",
                    "写一个固定的版本号",
                    each(ranges, artifact -> declaration(project, artifact) + artifact));
        }
        if (text.contains("COMPILATION ERROR")) {
            return buildFailed("Java 代码没有编译通过。没改过代码的话，是少了依赖，或者文件放错了模块", project, log);
        }
        AssertionError configuration = configuration(project, text);
        return configuration != null ? configuration : buildFailed("工程构建没有成功", project, log);
    }

    /** 插件和编译参数写错。Maven 只说是哪个插件，不说在 pom.xml 的哪一行。 */
    private static AssertionError configuration(Path project, String text) throws IOException {
        Matcher goal = Pattern.compile("(?m)Could not find goal '(.+?)' in plugin (\\S+) among available goals (.+?)(?: ->|$)").matcher(text);
        if (goal.find()) {
            return Grade.failure(
                    "插件没有这个目标：" + goal.group(1),
                    "可用的目标：" + goal.group(3).replace(", ", "、"),
                    where(project, "<goal>" + goal.group(1) + "</goal>", "") + goal.group(2) + " 没有 " + goal.group(1));
        }
        Matcher hint = Pattern.compile("Cannot load implementation hint '(.+?)'").matcher(text);
        if (hint.find()) {
            return Grade.failure(
                    "插件配置里的 implementation 写错了，没有这个类", "和课文里的类名一样", where(project, hint.group(1), "") + hint.group(1));
        }
        Matcher release = Pattern.compile("release version (\\d+) not supported").matcher(text);
        // 比 21 小还不认识，是 JDK 的问题，不是写错了
        if (release.find() && Integer.parseInt(release.group(1)) > 21) {
            String version = release.group(1);
            return Grade.failure(
                    "编译用的 Java 版本写错了，这台机器的 JDK 不认识 " + version,
                    "maven.compiler.release 是 21",
                    where(project, ">" + version + "<", "") + version);
        }
        Matcher empty = Pattern.compile("parameter (\\w+) contains null").matcher(text);
        if (empty.find()) {
            return Grade.failure(
                    "<" + empty.group(1) + "> 里有一个标签插件不认识，多半是名字拼错了",
                    "和课文里的标签名一样",
                    where(project, "<" + empty.group(1) + ">", "") + "看它里面的几行");
        }
        Matcher config = Pattern.compile("(?m)configuration of mojo (\\S+?)(?: for parameter (\\S+?))?: (.+?)(?: ->|$)").matcher(text);
        if (!config.find()) return null;
        Matcher quoted = Pattern.compile("element '(.+?)'").matcher(config.group(3));
        String name = config.group(2) != null ? config.group(2) : quoted.find() ? quoted.group(1) : null;
        return Grade.failure(
                name == null ? "插件的配置写错了" : "插件的配置写错了：<" + name + ">",
                EXPECTED,
                (name == null ? "" : where(project, "<" + name + ">", "")) + config.group(1) + "\n  Maven 原文：" + config.group(3));
    }

    private static AssertionError buildFailed(String note, Path project, String log) {
        return Grade.buildFailed(note, project, "notes", log);
    }

    /** 缺的是默认会运行的插件，版本又没有出现在任何一份 pom.xml 里：学习者没有写它的版本。 */
    private static List<String> defaultPlugins(Path project, List<String> absent) throws IOException {
        List<String> found = new ArrayList<>();
        for (String artifact : absent) {
            Matcher plugin = Pattern.compile("org\\.apache\\.maven\\.plugins:(maven-(?:resources|compiler|surefire|jar)-plugin):\\w+:(\\S+)")
                    .matcher(artifact);
            if (!plugin.matches() || !where(project, plugin.group(2), "").isEmpty()) continue;
            found.add(plugin.group(1) + " 没有写版本，这台机器上的 Maven 默认用 " + plugin.group(2));
        }
        return found;
    }

    /** 缺的是不是判题自己要用的：插件本身，或者 Maven 正在为它解析依赖。 */
    private static boolean fromJudge(String text, List<String> absent, List<String> judgeTools) {
        return judgeTools.stream().anyMatch(tool -> {
            // 插件 a:b:1.0 的文件写作 a:b:jar:1.0
            String file = tool.replaceFirst(":([^:]+)$", ":jar:$1");
            return text.contains("Plugin " + tool + " or one of its dependencies could not be resolved") || absent.contains(file);
        });
    }

    /** 判题时工程在临时目录里，换成学习者看得到的 workspace/9.6/notes/…。 */
    private static String relative(Path project, String text) throws IOException {
        // macOS 上 /var 是 /private/var 的链接，两种写法都会出现，长的先换
        String real = project.toRealPath().toString();
        return text.replace(real, SHOWN).replace(project.toAbsolutePath().toString(), SHOWN).replace('\\', '/');
    }

    /** 坐标写在哪一行。先找 artifactId 和版本写在一起的地方，那里才决定用哪个版本。 */
    private static String declaration(Path project, String artifact) throws IOException {
        String line = "<artifactId>" + artifactId(artifact) + "</artifactId>";
        String version = "<version>" + artifact.substring(artifact.lastIndexOf(':') + 1) + "</version>";
        String found = where(project, line, version);
        return found.isEmpty() ? where(project, line, "") : found;
    }

    /** 在各个 pom.xml 里找 text，并且 near 在同一行或后两行；写成「…/notes/pom.xml 第 3 行：」，找不到时是空的。 */
    private static String where(Path project, String text, String near) throws IOException {
        List<Path> poms;
        try (Stream<Path> files = Files.walk(project)) {
            poms = files.filter(path -> path.endsWith("pom.xml") && !project.relativize(path).toString().contains("target"))
                    .sorted(Comparator.comparing(Path::getNameCount).thenComparing(Comparator.naturalOrder()))
                    .toList();
        }
        for (Path pom : poms) {
            List<String> lines = Files.readAllLines(pom);
            for (int i = 0; i < lines.size(); i++) {
                if (!lines.get(i).contains(text)) continue;
                if (!String.join("\n", lines.subList(i, Math.min(i + 3, lines.size()))).contains(near)) continue;
                return relative(project, pom.toString()) + " 第 " + (i + 1) + " 行：";
            }
        }
        return "";
    }

    private interface Line {
        String of(String item) throws IOException;
    }

    private static String each(List<String> items, Line line) throws IOException {
        List<String> lines = new ArrayList<>();
        for (String item : items) lines.add(line.of(item));
        return String.join("\n", lines);
    }

    private static List<String> groups(Pattern pattern, String text) {
        return distinct(pattern, text, match -> match.group(1));
    }

    private static List<String> distinct(Pattern pattern, String text, Function<MatchResult, String> describe) {
        return pattern.matcher(text).results().map(describe).distinct().toList();
    }

    private static String artifactId(String coordinate) {
        return coordinate.split(":")[1];
    }
}
