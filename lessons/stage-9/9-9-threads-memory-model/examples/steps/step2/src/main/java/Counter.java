public class Counter {
    private volatile int value;
    public synchronized void increment() { value++; }
    public int get() { return value; }
}