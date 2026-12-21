import { useEffect, useId } from 'react';
import type { G7Api } from './api';
import { listAgentTools, useProjectCatalog } from './projectCatalog';
import './projects.css';

export function ProjectPicker({
  api,
  workspaceId,
  value = '',
  onChange,
  onSelectionValidityChange,
  disabled,
}: {
  api: Pick<G7Api, 'listProjects'>;
  workspaceId: string;
  value?: string;
  onChange: (projectId: string) => void;
  onSelectionValidityChange?: (valid: boolean) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const { catalog, reload } = useProjectCatalog(api, workspaceId);
  const projects = catalog.status === 'loaded' ? catalog.projects : [];
  const published = projects.filter((project) => project.activeVersion !== null);
  const project = published.find((item) => item.id === value);
  const version = project?.versions.find((item) => item.version === project.activeVersion);
  const valid = !value || !!version;

  useEffect(() => onSelectionValidityChange?.(valid), [onSelectionValidityChange, valid]);

  return (
    <div className="project-picker">
      <label htmlFor={id}>Agent 项目</label>
      <select
        id={id}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.value)}
      >
        <option value="">默认助手</option>
        {!!value && !project && <option value={value}>已选项目待确认</option>}
        {published.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name} v{item.activeVersion}
          </option>
        ))}
      </select>
      {catalog.status === 'loading' && <small role="status">正在读取 Agent 项目…</small>}
      {catalog.status === 'failed' && (
        <div className="project-notice" data-tone="error" role="alert">
          <p>无法读取 Agent 项目。可以重试，或使用默认助手。</p>
          <button type="button" disabled={disabled} onClick={reload}>
            重试加载项目
          </button>
        </div>
      )}
      {catalog.status === 'loaded' && value && !project && (
        <small role="status">当前工作区无法使用已选项目。请选择其他项目或默认助手。</small>
      )}
      {catalog.status === 'loaded' && !value && !published.length && (
        <small className="muted">当前工作区暂无已发布的 Agent 项目。</small>
      )}
      {project && version && (
        <div className="project-notice" role="status">
          <strong>
            {project.name} v{version.version}
          </strong>
          <p>发起运行时使用项目当时的生效版本。</p>
          <small>可用工具 {listAgentTools(version.tools)}</small>
        </div>
      )}
    </div>
  );
}
