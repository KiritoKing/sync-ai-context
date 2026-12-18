import crypto from 'node:crypto';
import fsSync, { constants } from 'node:fs';
import {
  access,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readlink,
  realpath,
  rename,
  rm,
  stat,
  symlink,
} from 'node:fs/promises';
import path from 'node:path';
import type { DiffSummary } from './types.js';

function hasCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

export async function pathExists(filePath: string): Promise<boolean> {
  try {
    await lstat(filePath);
    return true;
  } catch (error) {
    if (hasCode(error, 'ENOENT')) return false;
    throw error;
  }
}

export async function ensureParentDir(filePath: string): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
}

// Resolve existing ancestors even when the final directory has not been created.
async function resolvePotentialPath(filePath: string): Promise<string> {
  const parentPath = path.dirname(filePath);
  if (parentPath === filePath) return realpath(filePath);
  const parent = await resolvePotentialPath(parentPath);
  const name = path.basename(filePath);
  if (name === '..' && !(await pathExists(parent))) {
    throw new Error(
      `cannot resolve parent of missing directory: ${parentPath}`,
    );
  }
  const candidate = path.join(parent, name);
  return (await pathExists(candidate)) ? realpath(candidate) : candidate;
}

// The directory entry is what a replacement will remove. The final symlink,
// unlike its parents, must not be followed here.
export async function resolveEntryPath(filePath: string): Promise<string> {
  const absolute = path.isAbsolute(filePath)
    ? filePath
    : path.resolve(filePath);
  return path.join(
    await resolvePotentialPath(path.dirname(absolute)),
    path.basename(absolute),
  );
}

export async function existingRealPath(
  filePath: string,
): Promise<string | undefined> {
  try {
    return await realpath(await resolveEntryPath(filePath));
  } catch (error) {
    if (hasCode(error, 'ENOENT') || hasCode(error, 'ELOOP')) return undefined;
    throw error;
  }
}

export async function readableRealPath(
  filePath: string,
  kind: 'dir' | 'file',
): Promise<string> {
  const resolved = await realpath(await resolveEntryPath(filePath));
  const info = await stat(filePath);
  if (kind === 'dir' ? !info.isDirectory() : !info.isFile()) {
    throw new Error(`expected ${kind} at ${filePath}`);
  }
  await access(
    filePath,
    constants.R_OK | (kind === 'dir' ? constants.X_OK : 0),
  );
  return resolved;
}

// Preserve every entry needed to reach a source, including intermediate
// symlinks mentioned by other symlinks and their real parent directories.
export async function pathDependencies(filePath: string): Promise<string[]> {
  const entries = new Set<string>();

  async function visit(start: string): Promise<void> {
    let current = start;
    while (current !== path.dirname(current)) {
      const entry = await resolveEntryPath(current);
      if (!entries.has(entry)) {
        entries.add(entry);
        if (
          (await pathExists(entry)) &&
          (await lstat(entry)).isSymbolicLink()
        ) {
          const value = await readlink(entry);
          const linked = path.isAbsolute(value)
            ? value
            : path.dirname(entry) + path.sep + value;
          await visit(linked);
        }
      }
      current = path.dirname(current);
    }
  }

  await visit(path.isAbsolute(filePath) ? filePath : path.resolve(filePath));
  return Array.from(entries);
}

export function containsPath(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return (
    relative === '' ||
    (relative !== '..' &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative))
  );
}

export function pathsOverlap(first: string, second: string): boolean {
  return containsPath(first, second) || containsPath(second, first);
}

export async function hashFile(filePath: string): Promise<string> {
  const hash = crypto.createHash('sha256');
  await new Promise<void>((resolve, reject) => {
    const stream = fsSync.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('error', reject);
    stream.on('end', resolve);
  });
  return hash.digest('hex');
}

export async function buildFileHashMap(
  rootDir: string,
): Promise<Map<string, string>> {
  const root = await realpath(await resolveEntryPath(rootDir));
  const map = new Map<string, string>();

  async function walk(currentDir: string): Promise<void> {
    for (const entry of await readdir(currentDir, { withFileTypes: true })) {
      const absolute = path.join(currentDir, entry.name);
      const relative = path.relative(root, absolute);
      if (entry.isDirectory()) {
        map.set(relative, 'directory');
        await walk(absolute);
      } else if (entry.isSymbolicLink()) {
        // Node's cp preserves symlinks, resolving relative link text against
        // the source parent. Compare that destination without following it.
        const destination = path.resolve(currentDir, await readlink(absolute));
        map.set(relative, `link:${destination}`);
      } else if (entry.isFile()) {
        if (entry.name !== '.DS_Store')
          map.set(relative, `file:${await hashFile(absolute)}`);
      } else {
        throw new Error(`unsupported filesystem entry: ${absolute}`);
      }
    }
  }

  await walk(root);
  return map;
}

// Prepare the replacement before moving the existing entry. If installation
// fails, restore the old entry. A failed restore leaves the backup on disk.
async function replaceEntry(
  targetPath: string,
  prepare: (staged: string, parent: string) => Promise<void>,
): Promise<void> {
  const destination = await resolveEntryPath(targetPath);
  await ensureParentDir(destination);
  const parent = path.dirname(destination);
  const workspace = await mkdtemp(path.join(parent, '.context-sync-'));
  const staged = path.join(workspace, 'new');
  const backup = path.join(workspace, 'previous');
  let backupMoved = false;
  try {
    await prepare(staged, parent);
    if (await pathExists(destination)) {
      await rename(destination, backup);
      backupMoved = true;
    }
    try {
      await rename(staged, destination);
    } catch (error) {
      if (backupMoved) {
        await rename(backup, destination);
        backupMoved = false;
      }
      throw error;
    }
    backupMoved = false;
  } finally {
    if (!backupMoved) await rm(workspace, { recursive: true, force: true });
  }
}

export async function replaceWithCopy(
  sourcePath: string,
  targetPath: string,
): Promise<void> {
  const source = await realpath(await resolveEntryPath(sourcePath));
  await replaceEntry(targetPath, (staged) =>
    cp(source, staged, { recursive: true }),
  );
}

export async function replaceWithLink(
  sourcePath: string,
  targetPath: string,
  linkType: 'dir' | 'file',
): Promise<void> {
  const source = await realpath(await resolveEntryPath(sourcePath));
  await replaceEntry(targetPath, async (staged, parent) => {
    const relative = path.relative(parent, source);
    await symlink(relative, staged, linkType);
  });
}

export function diffHashMaps(
  source: Map<string, string>,
  target: Map<string, string>,
): DiffSummary {
  const modified: string[] = [];
  const missing: string[] = [];
  const extra: string[] = [];

  for (const [relPath, targetHash] of Array.from(target.entries())) {
    const sourceHash = source.get(relPath);
    if (!sourceHash) {
      extra.push(relPath);
      continue;
    }
    if (sourceHash !== targetHash) {
      modified.push(relPath);
    }
  }

  for (const relPath of Array.from(source.keys())) {
    if (!target.has(relPath)) {
      missing.push(relPath);
    }
  }

  return { modified, missing, extra };
}
