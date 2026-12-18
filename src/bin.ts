#!/usr/bin/env node
import { runCli } from './cli.js';

void (async () => {
  const code = await runCli(process.argv.slice(2));
  process.exitCode = code;
})();
