-- 交给客户的数据库管理员执行。:'password' 由执行的人填，不写在文件里
-- #region view
CREATE SCHEMA report;
CREATE VIEW report.lodging_standard AS
  SELECT xh, csmc, zj, je, sxrq, sfrq FROM zsbz;
-- #endregion view

-- #region role
CREATE ROLE mcp_ro LOGIN PASSWORD :'password' CONNECTION LIMIT 2;
ALTER ROLE mcp_ro SET statement_timeout = '5s';
ALTER ROLE mcp_ro SET default_transaction_read_only = on;
-- #endregion role

-- #region grant
-- PUBLIC 是「所有角色」，给它的权限人人都有，先收回来
REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE TEMPORARY ON DATABASE :"database" FROM PUBLIC;
GRANT USAGE ON SCHEMA report TO mcp_ro;
GRANT SELECT ON report.lodging_standard TO mcp_ro;
-- #endregion grant
