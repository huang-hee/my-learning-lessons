package com.example.testing;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import org.junit.jupiter.api.Test;

class PriceServiceTest {
  @Test
  void serviceUsesRepositoryAndDiscounts() {
    var repository = mock(PriceService.PriceRepository.class);
    when(repository.find("A")).thenReturn(100);
    var service = new PriceService(repository);
    assertEquals(90, service.finalPrice("A"));
  }

  @Test
  void constructorStoresRepository() {
    var service = new PriceService(sku -> 50);
    assertEquals(45, service.finalPrice("B"));
  }

  @Test
  void repeatableResult() {
    var repository = mock(PriceService.PriceRepository.class);
    when(repository.find("A")).thenReturn(100);
    assertEquals(90, new PriceService(repository).finalPrice("A"));
  }

  @Test
  void independentSku() {
    var service = new PriceService(sku -> sku.equals("A") ? 100 : 200);
    assertEquals(180, service.finalPrice("B"));
  }

  @Test
  void dynamicPort() {
    assertTrue(new ContainerizedDependency("postgres:16", 5544).jdbcUrl().contains("5544"));
  }

  @Test
  void rejectsInvalidPort() {
    assertThrows(
        IllegalArgumentException.class, () -> new ContainerizedDependency("postgres:16", 0));
    assertThrows(
        IllegalArgumentException.class, () -> new ContainerizedDependency("postgres:16", 65536));
  }

  @Test
  void rejectsBlankImage() {
    assertThrows(IllegalArgumentException.class, () -> new ContainerizedDependency("", 5432));
  }

  @Test
  void jdbcUrl() {
    assertEquals(
        "jdbc:postgresql://localhost:5432/lesson",
        new ContainerizedDependency("postgres:16", 5432).jdbcUrl());
  }
}
