public class Hello {
    public static void main(String[] args) {
        String name = args.length > 0 ? args[0] : "世界";
        System.out.println("你好，" + name);
    }
}
