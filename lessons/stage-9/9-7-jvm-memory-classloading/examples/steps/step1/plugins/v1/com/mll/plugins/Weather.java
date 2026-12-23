package com.mll.plugins;

import com.mll.lesson.Tool;

/** 天气工具的第一版。 */
public class Weather implements Tool {
    private static int served = 0;

    @Override
    public String run(String city) {
        served++;
        return city + "：晴（v1，第 " + served + " 次）";
    }
}
