package com.mll.text;

/** 插件自带的新版单位格式，和程序里的那个同名。 */
public final class Units {
    private Units() {}

    public static String degrees(int value) {
        return value + " °C";
    }
}
