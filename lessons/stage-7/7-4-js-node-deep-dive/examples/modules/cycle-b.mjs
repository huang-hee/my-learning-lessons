import { early, name } from './cycle-a.mjs';

export function readA() {
  try {
    return name;
  } catch (error) {
    return `${early()}，name 报 ${error.name}`;
  }
}
