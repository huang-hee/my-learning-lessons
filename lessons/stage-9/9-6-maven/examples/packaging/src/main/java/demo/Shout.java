package demo;

import org.apache.commons.lang3.StringUtils;

public final class Shout {
    private Shout() {}

    public static void main(String[] args) {
        System.out.println(StringUtils.center(" 打包成功 ", 20, "*"));
    }
}
