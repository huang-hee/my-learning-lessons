package demo;

import com.fasterxml.jackson.databind.ObjectMapper;

public final class ReadJson {
    private ReadJson() {}

    public static void main(String[] args) throws Exception {
        System.out.println(new ObjectMapper().readTree("{\"model\": \"claude\"}").get("model"));
    }
}
