package com.mll.lesson;

import java.nio.file.Path;

/** 从一个目录里加载插件的类。 */
public final class PluginClassLoader extends ClassLoader {
    private final Path dir;

    public PluginClassLoader(String name, Path dir, ClassLoader parent) {
        super(name, parent);
        this.dir = dir;
    }

    /** 父加载器找不到时会调用这里：从目录里读出字节，定义成类。 */
    @Override
    protected Class<?> findClass(String name) throws ClassNotFoundException {
        // TODO 第 1 步：在 dir 里找到对应的 .class 文件，读出来，交给 defineClass
        return null;
    }

    /** 插件自己的类优先用插件目录里的，Tool 和 java 开头的类交给父加载器。 */
    @Override
    protected Class<?> loadClass(String name, boolean resolve) throws ClassNotFoundException {
        // TODO 第 2 步：现在用的是默认规则，父加载器优先
        return super.loadClass(name, resolve);
    }
}
