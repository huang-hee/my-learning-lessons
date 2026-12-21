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
    throw new IllegalStateException("第 2 步尚未实现");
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
