package com.mll.agentcore.tool;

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
        Arithmetic parser = new Arithmetic(source);
        double value = parser.expression();
        parser.expectEnd();
        // double 除以零不抛异常，得到无穷大或 NaN
        if (!Double.isFinite(value)) {
            throw new ToolException("计算结果不是有限数值（可能除以了零）");
        }
        return value;
    }

    // region 优先级
    private double expression() {
        double value = term();
        while (true) {
            if (consume('+')) {
                value += term();
            } else if (consume('-')) {
                value -= term();
            } else {
                return value;
            }
        }
    }

    private double term() {
        double value = factor();
        while (true) {
            if (consume('*')) {
                value *= factor();
            } else if (consume('/')) {
                value /= factor();
            } else {
                return value;
            }
        }
    }
    // endregion 优先级

    private double factor() {
        if (consume('+')) {
            return factor();
        }
        if (consume('-')) {
            return -factor();
        }
        if (consume('(')) {
            double value = expression();
            if (!consume(')')) {
                throw error("缺少右括号");
            }
            return value;
        }
        return number();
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
