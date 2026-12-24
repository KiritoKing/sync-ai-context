import { randomUUID } from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { Stats } from 'node:fs';
import { pathExists, resolveEntryPath } from './fs-utils.js';
import { readRegularFile } from './rules-config.js';

interface OutputState {
  requested: string;
  target: string;
  text: string;
  info?: Stats;
}

function sameFile(a?: Stats, b?: Stats): boolean {
  if (!a || !b) return a === b;
  return a.dev === b.dev && a.ino === b.ino;
}

async function stateAt(requested: string): Promise<OutputState> {
  if (!(await pathExists(requested))) {
    return { requested, target: await resolveEntryPath(requested), text: '' };
  }
  const target = await fs.realpath(requested);
  return { requested, target, ...(await readRegularFile(target)) };
}

async function checkSectionAncestor(candidate: string, section: Stats) {
  let dir = path.dirname(candidate);
  for (;;) {
    if ((await pathExists(dir)) && sameFile(await fs.stat(dir), section)) {
      throw new Error('Output must not overwrite rule sources');
    }
    if (path.dirname(dir) === dir) return;
    dir = path.dirname(dir);
  }
}

export async function readOutput(
  requested: string,
  configPath: string,
  sectionDir: string,
) {
  const state = await stateAt(requested);
  const config = await fs.stat(configPath);
  if (state.target === configPath || sameFile(state.info, config))
    throw new Error('Output must not overwrite rule sources');
  // Hardlinks to a section are also input aliases, even outside the source tree.
  const section = await fs.stat(sectionDir);
  await checkSectionAncestor(state.target, section);
  await checkSectionAncestor(state.requested, section);
  if (state.info) {
    for (const entry of await fs.readdir(sectionDir, { withFileTypes: true })) {
      if (
        entry.isFile() &&
        sameFile(state.info, await fs.stat(path.join(sectionDir, entry.name)))
      ) {
        throw new Error('Output must not overwrite rule sources');
      }
    }
  }
  return state;
}

async function verify(state: OutputState) {
  const latest = await stateAt(state.requested);
  if (
    latest.target !== state.target ||
    latest.text !== state.text ||
    !sameFile(latest.info, state.info) ||
    latest.info?.mode !== state.info?.mode ||
    latest.info?.mtimeMs !== state.info?.mtimeMs ||
    latest.info?.size !== state.info?.size
  ) {
    throw new Error('Output changed concurrently; review and retry');
  }
}

export async function writeOutput(state: OutputState, text: string) {
  await verify(state);
  const parent = path.dirname(state.target);
  await fs.mkdir(parent, { recursive: true });
  const parentInfo = await fs.lstat(parent);
  if ((await fs.realpath(parent)) !== parent || !parentInfo.isDirectory())
    throw new Error('Output parent changed');
  // Serialize cooperating writers. A stale lock after a crash requires inspection.
  const lockPath = path.join(
    parent,
    '.' + path.basename(state.target) + '.rules.lock',
  );
  const lock = await fs.open(lockPath, 'wx', 0o600);
  const lockInfo = await lock.stat();
  const temp = path.join(parent, '.rules-' + randomUUID());
  let tempInfo: Stats | undefined;
  try {
    await verify(state);
    const handle = await fs.open(temp, 'wx', 0o600);
    tempInfo = await handle.stat();
    try {
      await handle.writeFile(text, 'utf8');
      await handle.chmod(state.info ? state.info.mode & 0o777 : 0o644);
      await handle.sync();
    } finally {
      await handle.close();
    }
    await verify(state);
    if (
      !sameFile(parentInfo, await fs.lstat(parent)) ||
      !sameFile(tempInfo, await fs.lstat(temp)) ||
      !sameFile(lockInfo, await fs.lstat(lockPath))
    )
      throw new Error('Output parent or staging file changed');
    await fs.rename(temp, state.target);
  } finally {
    await lock.close();
    if (
      tempInfo &&
      (await pathExists(temp)) &&
      sameFile(tempInfo, await fs.lstat(temp))
    )
      await fs.unlink(temp);
    if (
      (await pathExists(lockPath)) &&
      sameFile(lockInfo, await fs.lstat(lockPath))
    )
      await fs.unlink(lockPath);
  }
}
