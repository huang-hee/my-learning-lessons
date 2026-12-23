package com.mll.chat;

/** 对话模型。服务只认识这个接口，换成真实的模型时不用改别的代码。 */
public interface ChatModel {
    /** 连上模型、开始生成。连不上时抛出 ModelException。 */
    TokenStream open(String question);
}
