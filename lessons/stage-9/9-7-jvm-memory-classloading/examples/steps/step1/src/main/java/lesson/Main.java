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
    System.out.println("allocation=not-started");
  }

  public static void main(String[] args) {
    System.out.println(memorySummary());
    System.out.println("loader=" + Main.class.getClassLoader().getClass().getName());
    System.out.println("packages=" + loadCount());
    boundedAllocation();
  }
}
