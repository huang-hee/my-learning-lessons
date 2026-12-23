package com.mll.approvals;

/** 判题用：地址由判题进程给，每次运行都是一个新的数据库。 */
final class TempPostgres {
    private TempPostgres() {}

    static String url() {
        return part("^([^?]*).*$");
    }

    static String user() {
        return part("^.*[?&]user=([^&]*).*$");
    }

    static String password() {
        return part("^.*[?&]password=([^&]*).*$");
    }

    private static String part(String pattern) {
        return System.getProperty("judge.jdbc.url").replaceFirst(pattern, "$1");
    }
}
