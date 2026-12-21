package com.example.collections;
import java.util.*;
public final class CollectionPlanner {
 public List<String> uniqueInOrder(List<String> values) { return new ArrayList<>(new LinkedHashSet<>(values)); }
 public Map<String,Integer> countByUser(List<String> users) {
  Map<String,Integer> result=new LinkedHashMap<>(); for(String user:users) result.merge(user,1,Integer::sum); return result;
 }
 public List<String> topUsers(Map<String,Integer> counts,int limit) {
  return counts.entrySet().stream().sorted(Map.Entry.<String,Integer>comparingByValue().reversed().thenComparing(Map.Entry.comparingByKey())).limit(limit).map(Map.Entry::getKey).toList();
 }
 public List<String> snapshot(List<String> source) { return List.copyOf(source); }
}