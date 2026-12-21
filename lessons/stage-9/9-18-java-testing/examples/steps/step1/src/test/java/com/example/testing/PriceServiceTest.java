package com.example.testing;
import org.junit.jupiter.api.*; import static org.junit.jupiter.api.Assertions.*;
class PriceServiceTest { @Test @DisplayName("服务使用仓储价格并打九折") void price(){var s=new PriceService(sku -> 100);assertEquals(90,s.finalPrice("A"));} @Test @DisplayName("容器依赖生成正确连接串") void jdbc(){assertEquals("jdbc:postgresql://localhost:5432/lesson",new ContainerizedDependency("postgres:16",5432).jdbcUrl());} }
