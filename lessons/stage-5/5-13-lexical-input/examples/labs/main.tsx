// 地址里的 ?lab= 选实验，结果写进标题，由 run-lab.mjs 取走
import { LexicalComposer } from '@lexical/react/LexicalComposer';
import { ContentEditable } from '@lexical/react/LexicalContentEditable';
import { EditorRefPlugin } from '@lexical/react/LexicalEditorRefPlugin';
import { LexicalErrorBoundary } from '@lexical/react/LexicalErrorBoundary';
import { HistoryPlugin } from '@lexical/react/LexicalHistoryPlugin';
import { PlainTextPlugin } from '@lexical/react/LexicalPlainTextPlugin';
import type { LexicalEditor } from 'lexical';
import { createRoot } from 'react-dom/client';
import { ReferenceNode } from '../../solution/src/ui/composer/reference.ts';
import { PillNode } from './pill-node.tsx';

const labs = {
  nodes: () => import('./nodes.ts'),
  updates: () => import('./updates.ts'),
  history: () => import('./history.ts'),
  unsafe: () => import('./unsafe.ts'),
};

async function start(editor: LexicalEditor) {
  const lab = new URLSearchParams(location.search).get('lab') as keyof typeof labs;
  const { run } = await labs[lab]();
  document.title = JSON.stringify(await run(editor));
}

createRoot(document.querySelector('#root')!).render(
  <LexicalComposer
    initialConfig={{
      namespace: 'lab',
      nodes: [ReferenceNode, PillNode],
      onError(error) {
        throw error;
      },
    }}
  >
    <PlainTextPlugin
      contentEditable={<ContentEditable aria-label="实验" />}
      ErrorBoundary={LexicalErrorBoundary}
    />
    <HistoryPlugin />
    <EditorRefPlugin editorRef={(editor) => void (editor && start(editor))} />
  </LexicalComposer>,
);
