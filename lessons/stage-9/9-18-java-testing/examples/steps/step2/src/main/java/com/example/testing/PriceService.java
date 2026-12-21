package com.example.testing;

public class PriceService {
  private final PriceRepository repository;
  public PriceService(PriceRepository repository) { this.repository = repository; }
  public int finalPrice(String sku) { return repository.find(sku) * 9 / 10; }
  public interface PriceRepository { int find(String sku); }
}
