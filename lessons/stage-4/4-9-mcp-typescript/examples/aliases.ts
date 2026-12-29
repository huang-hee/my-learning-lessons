// MCP 允许的工具名，模型接口不一定收。
import { modelToolName } from '../solution/src/registry.ts';

for (const name of [
  'lookup',
  'policy.v1',
  'policy_v1',
  'export_monthly_travel_expense_report_as_spreadsheet_v1',
  'export_monthly_travel_expense_report_as_spreadsheet_v2',
]) {
  const alias = modelToolName('travel-europe', name);
  console.log(`${name}\n  → ${alias}（${alias.length} 个字符）`);
}
