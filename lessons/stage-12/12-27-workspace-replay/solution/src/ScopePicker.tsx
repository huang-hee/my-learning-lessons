import { scopes, scopeKey } from './fixtures.ts';
import type { Scope } from './model.ts';

export function ScopePicker({
  scope,
  onSwitch,
}: {
  scope: Scope;
  onSwitch: (scope: Scope) => void;
}) {
  return (
    <label className="scope">
      <span>切换空间</span>
      <select
        value={scopeKey(scope)}
        onChange={(event) => {
          const next = scopes.find((option) => scopeKey(option) === event.target.value);
          if (next) onSwitch(next);
        }}
      >
        {scopes.map((option) => (
          <option key={scopeKey(option)} value={scopeKey(option)}>
            {option.tenantName}／{option.workspaceName}
          </option>
        ))}
      </select>
    </label>
  );
}
