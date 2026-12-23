package com.mll.agentcore.tool;

import com.mll.agentcore.Todo;

/**
 * 递归下降解析四则运算。不用脚本引擎求值：表达式来自模型，可能被提示注入操纵，
 * 交给能执行代码的东西等于允许执行任意代码。
 *
 * <pre>
 * 文法（优先级从低到高）：
 *   expression = term (("+" | "-") term)*
 *   term       = factor (("*" | "/") factor)*
 *   factor     = ("+" | "-") factor | number | "(" expression ")"
 * </pre>
 */
public final class Arithmetic {

    private final String source;
    private int position;

    private Arithmetic(String source) {
        this.source = source;
    }

    public static double evaluate(String source) {
        // TODO 第 5 步：new 一个 Arithmetic，算出 expression()，检查后面没有多余的字符、结果是有限的数。
        throw Todo.unfinished(5, "Arithmetic.evaluate");
    }

    // region 优先级
    private double expression() {
        // TODO 第 5 步：一个 term，后面跟任意多个「+ term」或「- term」。
        throw Todo.unfinished(5, "Arithmetic.expression");
    }

    private double term() {
        // TODO 第 5 步：一个 factor，后面跟任意多个「* factor」或「/ factor」。
        throw Todo.unfinished(5, "Arithmetic.term");
    }
    // endregion 优先级

    private double factor() {
        // TODO 第 5 步：正负号后面跟 factor，或者括号里的 expression，或者 number()。
        throw Todo.unfinished(5, "Arithmetic.factor");
    }

    private double number() {
        skipSpaces();
        int start = position;
        skipDigits();
        if (position < source.length() && source.charAt(position) == '.') {
            position++;
            skipDigits();
        }
        String text = source.substring(start, position);
        if (text.isEmpty() || text.equals(".")) {
            throw error("这里应该是数字");
        }
        return Double.parseDouble(text);
    }

    /** 没有这一步，「1 2」会得到 1：前半段合法，后面多出来的内容没人看。 */
    private void expectEnd() {
        skipSpaces();
        if (position < source.length()) {
            throw error("多余的字符");
        }
    }

    private boolean consume(char symbol) {
        skipSpaces();
        if (position >= source.length() || source.charAt(position) != symbol) {
            return false;
        }
        position++;
        return true;
    }

    private void skipSpaces() {
        while (position < source.length() && source.charAt(position) == ' ') {
            position++;
        }
    }

    private void skipDigits() {
        while (position < source.length()
                && source.charAt(position) >= '0'
                && source.charAt(position) <= '9') {
            position++;
        }
    }

    private ToolException error(String reason) {
        return new ToolException("表达式不合法：" + reason + "（第 " + (position + 1) + " 个字符）");
    }
}
