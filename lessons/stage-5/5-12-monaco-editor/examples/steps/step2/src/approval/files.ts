import type { EditorFile } from '../ui/editor-types.ts';
import { checkParameters, parameterSchema, sample } from './parameters.ts';
import { checkTemplate, templates, upstream } from './template.ts';

export const files: EditorFile[] = [
  { name: 'parameters.json', language: 'json', schema: parameterSchema, check: checkParameters },
  {
    name: 'notice.prompt',
    language: 'prompt-template',
    variables: upstream.notice,
    check: (text) => checkTemplate(text, upstream.notice),
  },
  {
    name: 'summary.prompt',
    language: 'prompt-template',
    variables: upstream.summary,
    check: (text) => checkTemplate(text, upstream.summary),
  },
];

export type Texts = Record<string, string>;

export const initialTexts: Texts = {
  'parameters.json': sample(600),
  'notice.prompt': templates.notice,
  'summary.prompt': templates.summary,
};
