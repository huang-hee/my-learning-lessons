package com.mll.desk;

/** 一条笔记。owner 是写它的人。 */
public record Note(String id, String owner, String text) {}
