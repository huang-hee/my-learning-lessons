public class Counter {
    private volatile int value;
    public void increment() { value++; }
    public int get() { return value; }
}