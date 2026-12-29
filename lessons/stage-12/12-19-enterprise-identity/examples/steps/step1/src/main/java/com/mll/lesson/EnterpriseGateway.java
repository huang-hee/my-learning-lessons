package com.mll.lesson;

import java.io.IOException;

/** 往企业系统里新建一条资源，返回那边的编号。同一个 operationId 不管调用几次，只会建一条。 */
interface EnterpriseGateway {
    String create(Registration registration, ResourceKind kind, String operationId, Content content)
            throws IOException, InterruptedException;
}
