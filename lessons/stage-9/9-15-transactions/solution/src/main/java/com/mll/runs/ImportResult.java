package com.mll.runs;

import java.util.List;

/** 批量导入的结果：存进去几条，跳过了哪几条（标题）。 */
public record ImportResult(int saved, List<String> skipped) {}
