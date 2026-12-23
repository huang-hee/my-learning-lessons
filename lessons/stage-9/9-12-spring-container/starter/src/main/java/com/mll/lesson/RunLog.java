package com.mll.lesson;

import java.time.Clock;
import java.time.LocalTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;

/** 一次运行的记录，每次运行都要用新的。 */
public class RunLog {
    private final Clock clock;
    private final List<String> lines = new ArrayList<>();

    public RunLog(Clock clock) {
        this.clock = clock;
    }

    public void add(String text) {
        LocalTime now = LocalTime.now(clock).truncatedTo(ChronoUnit.SECONDS);
        lines.add(now + " " + text);
    }

    public List<String> lines() {
        return List.copyOf(lines);
    }
}
