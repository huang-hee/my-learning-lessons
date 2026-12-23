package com.mll.desk;

/** 出错时返回的 JSON。 */
public record ErrorBody(Detail error) {
    public record Detail(String code, String message) {}

    static ErrorBody of(String code, String message) {
        return new ErrorBody(new Detail(code, message));
    }
}
