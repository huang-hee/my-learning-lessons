-- 读这个分区的下一条新消息，返回它的编号；没有可读的返回 nil。
-- 还有没确认的消息时不读：它做完之前，后面的不能开始。
-- 判断和读取放在一个脚本里，两个消费者不会同时各读走一条。
local stream, group, consumer = KEYS[1], ARGV[1], ARGV[2]
if redis.call('XPENDING', stream, group)[1] > 0 then
  return nil
end
local read = redis.call('XREADGROUP', 'GROUP', group, consumer,
  'COUNT', 1, 'STREAMS', stream, '>')
if not read then
  return nil
end
return read[1][2][1][1]
