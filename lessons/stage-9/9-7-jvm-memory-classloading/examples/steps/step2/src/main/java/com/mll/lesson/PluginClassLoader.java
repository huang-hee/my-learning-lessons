package com.mll.lesson;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;

/** 从一个目录里加载插件的类。 */
public final class PluginClassLoader extends ClassLoader {
    private final Path dir;

    public PluginClassLoader(String name, Path dir, ClassLoader parent) {
        super(name, parent);
        this.dir = dir;
    }

    // region find-class
    /** 父加载器找不到时会调用这里：从目录里读出字节，定义成类。 */
    @Override
    protected Class<?> findClass(String name) throws ClassNotFoundException {
        Path file = dir.resolve(name.replace('.', '/') + ".class");
        if (!Files.isRegularFile(file)) {
            throw new ClassNotFoundException(name + "（插件目录 " + dir + " 里没有）");
        }
        try {
            byte[] bytes = Files.readAllBytes(file);
            return defineClass(name, bytes, 0, bytes.length);
        } catch (IOException e) {
            throw new ClassNotFoundException(name + "（读不出 " + file + "）", e);
        }
    }

    // endregion find-class

    // region load-class
    /** 插件自己的类优先用插件目录里的，Tool 和 java 开头的类交给父加载器。 */
    @Override
    protected Class<?> loadClass(String name, boolean resolve) throws ClassNotFoundException {
        if (name.startsWith("java.") || name.equals(Tool.class.getName())) {
            return super.loadClass(name, resolve);
        }
        synchronized (getClassLoadingLock(name)) {
            Class<?> loaded = findLoadedClass(name);
            if (loaded != null) return loaded;
            try {
                return findClass(name);
            } catch (ClassNotFoundException notInPlugin) {
                return super.loadClass(name, resolve);
            }
        }
    }
    // endregion load-class
}
