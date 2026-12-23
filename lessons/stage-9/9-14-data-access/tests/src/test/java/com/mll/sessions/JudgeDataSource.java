package com.mll.sessions;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.sql.CallableStatement;
import java.sql.Connection;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicInteger;
import javax.sql.DataSource;
import org.springframework.jdbc.datasource.DelegatingDataSource;

/** 包在连接池外面，记下借出去还没还的连接，数执行了几次 SQL、取回了几行。 */
class JudgeDataSource extends DelegatingDataSource {
    final Set<Connection> borrowed = ConcurrentHashMap.newKeySet();
    final AtomicInteger executions = new AtomicInteger();
    final AtomicInteger loans = new AtomicInteger();
    final AtomicInteger rows = new AtomicInteger();

    JudgeDataSource(DataSource target) {
        super(target);
    }

    @Override
    public Connection getConnection() throws SQLException {
        Connection real = super.getConnection();
        borrowed.add(real);
        loans.incrementAndGet();
        return wrap(Connection.class, real);
    }

    /** 替没有归还的代码归还，免得后面的用例借不到连接。 */
    int takeBack() throws SQLException {
        int count = borrowed.size();
        for (Connection connection : borrowed) {
            connection.close();
        }
        borrowed.clear();
        return count;
    }

    private <T> T wrap(Class<T> type, T target) {
        return type.cast(Proxy.newProxyInstance(
                type.getClassLoader(), new Class<?>[] {type}, (proxy, method, arguments) -> {
                    String name = method.getName();
                    if (type == Connection.class && name.equals("close")) borrowed.remove(target);
                    if (Statement.class.isAssignableFrom(type) && name.startsWith("execute")) executions.incrementAndGet();
                    if (name.equals("equals")) return proxy == arguments[0];
                    if (name.equals("hashCode")) return System.identityHashCode(proxy);
                    Object result;
                    try {
                        result = method.invoke(target, arguments);
                    } catch (InvocationTargetException e) {
                        throw e.getCause();
                    }
                    if (type == ResultSet.class && name.equals("next") && Boolean.TRUE.equals(result)) rows.incrementAndGet();
                    if (result instanceof ResultSet set) return wrap(ResultSet.class, set);
                    if (result instanceof CallableStatement statement) return wrap(CallableStatement.class, statement);
                    if (result instanceof PreparedStatement statement) return wrap(PreparedStatement.class, statement);
                    if (result instanceof Statement statement) return wrap(Statement.class, statement);
                    return result;
                }));
    }
}
