/**
 * Profile file transaction primitives: serialized per-file write locks, atomic
 * `.bak` backups, stat stamps, and the main-session loaded-set fallback store.
 * @module tool-governance/runtime/file-tx
 */
import { closeSync, constants as fsConstants, copyFileSync, fsyncSync, openSync, renameSync, statSync, unlinkSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { dirname } from 'node:path';
import { setOwn } from '../core/config.js';
import { readJsonConfigFile, syncDirectory, writeAtomicText } from '../core/fs-store.js';

/** Whether `path` currently names a regular file. */
export function fileExists(path) {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

/** Whether `path` can be opened for reading (ENOENT counts as readable). */
export function fileReadable(path) {
  try {
    const fd = openSync(path, 'r');
    closeSync(fd);
    return true;
  } catch (error) {
    return error?.code === 'ENOENT';
  }
}

/** Cheap metadata stamp to detect external modifications or deletions. */
export function fileStamp(path) {
  try {
    const stat = statSync(path);
    return `${stat.mtimeMs}:${stat.size}`;
  } catch {
    return 'missing';
  }
}

/**
 * Copy `source` to `target` through an exclusive temp file, fsync, rename,
 * and directory fsync so a crash mid-copy never leaves a truncated `.bak`.
 * @param {string} source - file to copy.
 * @param {string} target - destination path.
 * @returns {boolean} true once `target` holds the full copy.
 */
export function copyFileAtomically(source, target) {
  const tmp = `${target}.tmp.${process.pid}.${randomBytes(6).toString('hex')}`;
  let created = false;
  try {
    copyFileSync(source, tmp, fsConstants.COPYFILE_EXCL);
    created = true;
    const fd = openSync(tmp, 'r+');
    try {
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    renameSync(tmp, target);
    created = false;
    syncDirectory(dirname(target));
    return true;
  } catch (error) {
    if (created) {
      try { unlinkSync(tmp); } catch {}
    }
    throw error;
  }
}

/**
 * Create a file transaction helper with per-bucket async write serialization
 * and unified atomic `.bak` backups.
 * @param {{ logger?: (message: string) => void }} [options]
 */
export function createFileTx({ logger = () => {} } = {}) {
  const queues = new Map();

  /**
   * Serialize async read-modify-write transactions targeting the same config file.
   * @template T
   * @param {string} bucket - logical lock key (e.g. `'policy'`, `'summaries'`, `'slim'`, `'draft'`).
   * @param {() => Promise<T> | T} fn - critical-section work.
   * @returns {Promise<T>}
   */
  function withLock(bucket, fn) {
    const previous = queues.get(bucket) ?? Promise.resolve();
    const run = previous.then(() => fn());
    const tail = run.catch(() => {});
    queues.set(bucket, tail);
    tail.finally(() => {
      if (queues.get(bucket) === tail) queues.delete(bucket);
    });
    return run;
  }

  /**
   * Keep the previous file bytes beside `filePath` as `<filePath>.bak`.
   * Checks live disk state so external creations/permissions are respected.
   * @param {string} filePath - live config file path.
   * @param {string} label - diagnostic label.
   * @returns {boolean} true when a backup was written.
   */
  function backupFile(filePath, label) {
    try {
      if (!fileExists(filePath)) return false;
      if (!fileReadable(filePath)) return false;
      copyFileAtomically(filePath, `${filePath}.bak`);
      return true;
    } catch (error) {
      logger(`${label} backup failed: ${error?.message ?? error}`);
      return false;
    }
  }

  /**
   * Build the bounded main-session loaded-set fallback store (`tool-governance-state.json`).
   * @param {string} stateFile - fallback store path.
   * @param {number} maxSessions - maximum retained main sessions.
   */
  function createLoadedStore(stateFile, maxSessions) {
    let writeQueue = Promise.resolve();

    function read() {
      const loaded = readJsonConfigFile(stateFile, 'loaded-state file');
      if (!loaded.exists || !loaded.readable || loaded.corrupt) return {};
      const parsed = loaded.raw;
      return parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
    }

    function writeNow(sessionId, snapshot) {
      const all = read();
      setOwn(all, sessionId, snapshot);
      const keys = Object.keys(all);
      if (keys.length > maxSessions) {
        for (const key of keys.slice(0, keys.length - maxSessions)) delete all[key];
      }
      writeAtomicText(stateFile, `${JSON.stringify(all, null, 2)}\n`);
    }

    function write(sessionId, names) {
      const snapshot = [...names].sort();
      writeQueue = writeQueue
        .then(() => writeNow(sessionId, snapshot))
        .catch(error => logger(`loaded-state fallback write failed: ${error?.message ?? error}`));
      return writeQueue;
    }

    return { read, write };
  }

  return { withLock, backupFile, createLoadedStore };
}
