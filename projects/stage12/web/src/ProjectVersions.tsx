import type { Stage12AgentConfig, Stage12AgentProject } from '@mll/contracts';
import { agentTools, listAgentTools, sameAgentConfig } from './projectCatalog';

const recordedTime = new Intl.DateTimeFormat('zh-CN', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export function ProjectConfig({ config }: { config: Stage12AgentConfig }) {
  return (
    <dl className="project-config">
      <div>
        <dt>运行指令</dt>
        <dd className="project-instructions">{config.instructions}</dd>
      </div>
      <div>
        <dt>可用工具</dt>
        <dd>{listAgentTools(config.tools)}</dd>
      </div>
    </dl>
  );
}

export function ProjectBadge({ version }: { version: number | null }) {
  return (
    <span className="project-tag" data-tone={version === null ? 'warning' : 'success'}>
      {version === null ? '暂无已发布版本' : `生效中 v${version}`}
    </span>
  );
}

export function ProjectDetails({
  project,
  canWrite,
  edit,
  compare,
  showVersion,
  useProject,
}: {
  project: Stage12AgentProject;
  canWrite: boolean;
  edit: () => void;
  compare: () => void;
  showVersion: (version: number) => void;
  useProject?: () => void;
}) {
  const active = project.versions.find((item) => item.version === project.activeVersion);
  const hasDraft = !active || !sameAgentConfig(active, project.draft);

  return (
    <section className="panel project-panel project-details" aria-label="项目详情">
      <div className="project-heading">
        <h2>{project.name}</h2>
        <ProjectBadge version={project.activeVersion} />
      </div>
      <ProjectConfig config={active ?? project.draft} />
      {active && hasDraft && <p className="muted">有待发布的草稿。</p>}
      <div className="actions">
        {canWrite && (
          <button type="button" onClick={edit}>
            编辑草稿
          </button>
        )}
        {canWrite && hasDraft && (
          <button type="button" className="primary" onClick={compare}>
            {active ? '对比并发布' : '发布首版'}
          </button>
        )}
        {canWrite && active && useProject && (
          <button type="button" className={hasDraft ? undefined : 'primary'} onClick={useProject}>
            用于新运行
          </button>
        )}
      </div>
      {project.versions.length > 0 && (
        <section className="project-records" aria-label="版本记录">
          <h3>版本记录</h3>
          <ul className="project-history">
            {project.versions.toReversed().map((item) => (
              <li key={item.version} className="project-heading">
                <div>
                  <strong>v{item.version}</strong>
                  <p className="muted">
                    {active?.version === item.version ? '当前生效' : '历史版本'}
                  </p>
                  <time dateTime={item.createdAt}>
                    {recordedTime.format(new Date(item.createdAt))}
                  </time>
                </div>
                <button type="button" onClick={() => showVersion(item.version)}>
                  查看 v{item.version}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {project.releases.length > 0 && (
        <section className="project-records" aria-label="发布历史">
          <h3>发布历史</h3>
          <ol className="project-history">
            {project.releases.toReversed().map((release, index) => (
              <li key={project.releases.length - index} className="project-heading">
                <span>
                  {release.action === 'publish' ? '发布' : '回退到'} v{release.version}
                </span>
                <time dateTime={release.createdAt}>
                  {recordedTime.format(new Date(release.createdAt))}
                </time>
              </li>
            ))}
          </ol>
        </section>
      )}
    </section>
  );
}

export function ProjectComparison({
  currentVersion,
  current,
  targetLabel,
  target,
}: {
  currentVersion: number | null;
  current?: Stage12AgentConfig;
  targetLabel: string;
  target: Stage12AgentConfig;
}) {
  const added = target.tools.filter((tool) => !current?.tools.includes(tool));
  const removed = current?.tools.filter((tool) => !target.tools.includes(tool)) ?? [];

  return (
    <>
      <div className="project-comparison">
        <section className="project-notice" aria-label="当前配置">
          <h3>{current ? `当前 v${currentVersion}` : '暂无已发布版本'}</h3>
          {current && <ProjectConfig config={current} />}
        </section>
        <section className="project-version-target" aria-label="目标配置">
          <h3>{targetLabel}</h3>
          <ProjectConfig config={target} />
        </section>
      </div>
      <dl className="project-differences" aria-label="配置差异">
        <div>
          <dt>指令</dt>
          <dd>{current?.instructions === target.instructions ? '无变化' : '有变更'}</dd>
        </div>
        <div>
          <dt>工具</dt>
          <dd>
            {!added.length && !removed.length && '无变化'}
            {added.length > 0 && (
              <span>新增 {added.map((tool) => agentTools[tool]).join('、')}</span>
            )}
            {removed.length > 0 && (
              <span>移除 {removed.map((tool) => agentTools[tool]).join('、')}</span>
            )}
          </dd>
        </div>
      </dl>
    </>
  );
}
