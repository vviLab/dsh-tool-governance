/**
 * Shared profile path validation, safe JSON file reading, and atomic writes
 * for `tool-governance*.json` configuration stores.
 * @module tool-governance/core/fs-store
 */
import { closeSync, fstatSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, unlinkSync, writeSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname, join, relative, resolve } from 'node:path';

/** Upper bound on any single JSON config file read synchronously (16 MiB). */
export const MAX_CONFIG_FILE_BYTES = 16 * 1024 * 1024;

const UNSAFE_PROFILE_NAME = /[\\/\0]/u;

/**
 * Validate one profile directory name segment to prevent path traversal.
 * @param {string | undefined} profileName - candidate profile name.
 * @returns {string} validated single path segment (`'web'` when empty/omitted).
 */
export function normalizeProfileName(profileName) {
  if (profileName === undefined || profileName === null) return 'web';
  if (typeof profileName !== 'string') {
    throw new Error(`invalid profileName: expected string, received ${typeof profileName}`);
  }
  const trimmed = profileName.trim();
  if (trimmed.length === 0) return 'web';
  if (trimmed === '.' || trimmed === '..' || UNSAFE_PROFILE_NAME.test(trimmed)) {
    throw new Error(`invalid profileName ${JSON.stringify(profileName)}: must be a single path segment`);
  }
  return trimmed;
}

/**
 * Resolve one config file path under a profile directory with traversal guard.
 * @param {string | undefined} profileDir - explicit `ctx.profileContext.dir`.
 * @param {string | undefined} profileName - `ctx.profileContext.name`.
 * @param {string} home - DSH home directory.
 * @param {string} filename - config file basename.
 * @returns {string} resolved config file path.
 */
export function profileFilePath(profileDir, profileName, home, filename) {
  if (typeof profileDir === 'string' && profileDir.length > 0) {
    return join(profileDir, filename);
  }
  const name = normalizeProfileName(profileName);
  const profilesRoot = resolve(home, 'profiles');
  const candidate = resolve(profilesRoot, name, filename);
  const rel = relative(profilesRoot, candidate);
  if (rel.length === 0 || rel.startsWith('..') || rel.includes(`..${process.platform === 'win32' ? '\\' : '/'}`)) {
    throw new Error(`profile path escapes profiles root for ${JSON.stringify(name)}`);
  }
  return join(home, 'profiles', name, filename);
}

/**
 * Write an entire Buffer to an open file descriptor, looping on short writes.
 * @param {number} fd - open writable file descriptor.
 * @param {Buffer} buffer - bytes to write completely.
 */
export function writeAllSync(fd, buffer) {
  let offset = 0;
  while (offset < buffer.length) {
    const written = writeSync(fd, buffer, offset, buffer.length - offset);
    if (written <= 0) {
      throw new Error('short write returned 0 bytes');
    }
    offset += written;
  }
}

/** Best-effort directory entry durability after a rename. */
export function syncDirectory(dir) {
  try {
    const fd = openSync(dir, 'r');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
  } catch {
    // Not every platform permits opening a directory; the file itself is synced.
  }
}

/**
 * Atomically write UTF-8 text to `path` via an O_EXCL temp file, full write
 * loop, fsync, rename, and directory fsync. Never unlinks a colliding existing
 * file when `openSync(..., 'wx')` fails with `EEXIST`.
 * @param {string} path - destination path.
 * @param {string} payload - UTF-8 contents.
 */
export function writeAtomicText(path, payload) {
  const dir = dirname(path);
  mkdirSync(dir, { recursive: true });
  const tmp = `${path}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`;
  let fd;
  let created = false;
  try {
    fd = openSync(tmp, 'wx', 0o600);
    created = true;
    writeAllSync(fd, Buffer.from(payload, 'utf8'));
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameSync(tmp, path);
    created = false;
    syncDirectory(dir);
  } catch (error) {
    if (fd !== undefined) {
      try { closeSync(fd); } catch {}
    }
    if (created) {
      try { unlinkSync(tmp); } catch {}
    }
    throw error;
  }
}

/**
 * Remove a config file cleanly. `force: true` ignores ENOENT while surfacing
 * real filesystem failures (EACCES, EROFS, EISDIR, EIO).
 * @param {string} path - target file path.
 */
export function removeConfigFile(path) {
  rmSync(path, { force: true });
}

/**
 * Safely read and parse a bounded JSON file via an opened descriptor (`fstatSync`
 * guards against FIFOs, directories, and oversized files without TOCTOU).
 * @param {string} path - file path.
 * @param {string} label - human-readable label for warning messages.
 * @param {{ maxBytes?: number }} [options] - read bounds.
 * @returns {{ exists: boolean, readable: boolean, corrupt: boolean, raw: unknown, warnings: string[] }}
 */
export function readJsonConfigFile(path, label, { maxBytes = MAX_CONFIG_FILE_BYTES } = {}) {
  let fd;
  let text;
  try {
    fd = openSync(path, 'r');
    const info = fstatSync(fd);
    if (!info.isFile()) {
      return {
        exists: true,
        readable: false,
        corrupt: true,
        raw: undefined,
        warnings: [`cannot read ${label} ${path}: target is not a regular file`],
      };
    }
    if (info.size > maxBytes) {
      return {
        exists: true,
        readable: false,
        corrupt: true,
        raw: undefined,
        warnings: [`cannot read ${label} ${path}: file size ${info.size} exceeds ${maxBytes} bytes`],
      };
    }
    text = readFileSync(fd, 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') {
      return { exists: false, readable: true, corrupt: false, raw: undefined, warnings: [] };
    }
    return {
      exists: true,
      readable: false,
      corrupt: true,
      raw: undefined,
      warnings: [`cannot read ${label} ${path}: ${error?.message ?? error}`],
    };
  } finally {
    if (fd !== undefined) {
      try { closeSync(fd); } catch {}
    }
  }
  try {
    const raw = JSON.parse(text);
    return { exists: true, readable: true, corrupt: false, raw, warnings: [] };
  } catch (error) {
    return {
      exists: true,
      readable: true,
      corrupt: true,
      raw: undefined,
      warnings: [`${label} ${path} is not valid JSON: ${error?.message ?? error}`],
    };
  }
}
