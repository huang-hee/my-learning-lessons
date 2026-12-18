import { createServer } from 'node:http';
import { makeHandler } from './index.ts';

createServer(makeHandler()).listen(8080, process.env['LAB_BIND'] ?? '127.0.0.1');
