package com.mll.sessions;

/** 会话列表的筛选条件。ownerId、keyword 是 null 时表示不按它筛选。 */
public record SessionFilter(String ownerId, String keyword, int limit) {}
