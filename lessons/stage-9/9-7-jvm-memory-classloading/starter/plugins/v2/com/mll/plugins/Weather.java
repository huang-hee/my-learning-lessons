package com.mll.plugins;

import com.mll.lesson.Tool;
import com.mll.text.Units;

/** 天气工具的第二版：多报一个温度。 */
public class Weather implements Tool {
    private static int served = 0;

    @Override
    public String run(String city) {
        served++;
        return city + "：晴，" + Units.degrees(26) + "（v2，第 " + served + " 次）";
    }
}
