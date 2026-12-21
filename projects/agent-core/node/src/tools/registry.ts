import type { ToolDefinition } from '../llm/chat-client.ts';
import { calculator } from './calculator.ts';
import { saveNote } from './save-note.ts';
import { slowTask } from './slow-task.ts';
import type { Tool } from './types.ts';

const TOOLS: readonly Tool[] = [calculator, saveNote, slowTask];

export function findTool(name: string): Tool | undefined {
  return TOOLS.find((tool) => tool.name === name);
}

/** 请求模型时附带的工具说明。 */
export function toolDefinitions(tools: readonly Tool[] = TOOLS): ToolDefinition[] {
  return tools.map((tool) => ({
    type: 'function',
    function: { name: tool.name, description: tool.description, parameters: tool.parameters },
  }));
}
