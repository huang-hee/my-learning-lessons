package lesson;

import java.lang.management.ManagementFactory;
import java.lang.management.MemoryPoolMXBean;
import java.util.ArrayList;
import java.util.List;

public final class Main {
  static String collectors() {
    return ManagementFactory.getGarbageCollectorMXBeans().stream()
        .map(bean -> bean.getName() + "(" + bean.getCollectionCount() + ")")
        .reduce((a, b) -> a + "," + b).orElse("none");
  }

  static void allocateAndRelease() {
    List<byte[]> batch = new ArrayList<>();
    for (int i = 0; i < 32; i++) batch.add(new byte[256 * 1024]);
    batch.clear();
    System.gc();
    System.out.println("gc.requested=false");
  }

  static void printPools() {
    for (MemoryPoolMXBean pool : ManagementFactory.getMemoryPoolMXBeans())
      System.out.println("pool=" + pool.getName());
  }

  public static void main(String[] args) {
    System.out.println("collectors=" + collectors());
    allocateAndRelease();
    printPools();
  }
}
