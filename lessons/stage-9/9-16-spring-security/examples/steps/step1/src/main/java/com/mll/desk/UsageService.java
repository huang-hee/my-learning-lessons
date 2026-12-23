package com.mll.desk;

import java.util.Map;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;

/** 每个人写了多少条笔记，只给管理员看。 */
@Service
public class UsageService {
    private final NoteStore store;

    UsageService(NoteStore store) {
        this.store = store;
    }

    public Map<String, Long> countByOwner() {
        return store.all().stream()
                .collect(Collectors.groupingBy(
                        Note::owner, Collectors.counting()));
    }
}
