package lesson;

import java.lang.management.ManagementFactory;
import java.util.ArrayList;
import java.util.List;

public final class Main {
  static String memorySummary() {
    var heap = ManagementFactory.getMemoryMXBean().getHeapMemoryUsage();
    return "heap.used=" + heap.getUsed() + ", heap.max=" + heap.getMax();
  }

  static int loadCount() {
    return Main.class.getClassLoader().getDefinedPackages().length;
  }

  static void boundedAllocation() {
    List<byte[]> blocks = new ArrayList<>();
    try {
      for (int i = 0; i < 64; i++) blocks.add(new byte[1024 * 1024]);
      System.out.println("allocation=completed blocks=" + blocks.size());
    } catch (OutOfMemoryError error) {
      blocks.clear();
      System.out.println("allocation=limited");
    }
  }

  public static void main(String[] args) {
    System.out.println(memorySummary());
    System.out.println("loader=" + Main.class.getClassLoader().getClass().getName());
    System.out.println("packages=" + loadCount());
    boundedAllocation();
  }
}
