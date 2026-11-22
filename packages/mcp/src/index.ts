#!/usr/bin/env node
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { Recorder } from './recording-state';
import { createServer } from './server';

// stdout carries the MCP protocol; all logs go to stderr.
const recorder = new Recorder();
serveStdio(() => createServer(recorder));
console.error('[refraction] MCP server ready on stdio');

const shutdown = async () => {
  await recorder.abort().catch(() => {});
  process.exit(0);
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
