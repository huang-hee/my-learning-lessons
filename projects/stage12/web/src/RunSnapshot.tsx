import type { Stage12AgentSnapshot } from '@mll/contracts';
import { listAgentTools } from './projectCatalog';
import './projects.css';

export function RunSnapshot({ snapshot }: { snapshot?: Stage12AgentSnapshot }) {
  if (!snapshot) return null;

  return (
    <section className="project-notice run-agent-snapshot" aria-label="运行版本">
      <h2>
        {snapshot.projectName} v{snapshot.version}
      </h2>
      <p>本次运行已固定此版本。</p>
      <dl>
        <div>
          <dt>运行指令</dt>
          <dd className="project-instructions">{snapshot.instructions}</dd>
        </div>
        <div>
          <dt>可用工具</dt>
          <dd>{listAgentTools(snapshot.tools)}</dd>
        </div>
      </dl>
    </section>
  );
}
