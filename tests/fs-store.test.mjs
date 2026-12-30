import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  normalizeProfileName,
  profileFilePath,
  readJsonConfigFile,
  removeConfigFile,
  writeAtomicText,
} from '../src/core/fs-store.js';

function makeTemp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'tg-fs-store-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('normalizeProfileName and profileFilePath reject traversal and invalid segments', () => {
  assert.equal(normalizeProfileName(undefined), 'web');
  assert.equal(normalizeProfileName(''), 'web');
  assert.equal(normalizeProfileName('  work  '), 'work');
  assert.throws(() => normalizeProfileName('..'), /single path segment/);
  assert.throws(() => normalizeProfileName('.'), /single path segment/);
  assert.throws(() => normalizeProfileName('../escape'), /single path segment/);
  assert.throws(() => normalizeProfileName('a/b'), /single path segment/);
  assert.throws(() => normalizeProfileName('a\\b'), /single path segment/);
  assert.throws(() => normalizeProfileName('bad\0name'), /single path segment/);
  assert.throws(() => normalizeProfileName(123), /expected string/);

  assert.equal(profileFilePath('/explicit/dir', '../ignored', '/home', 'a.json'), '/explicit/dir/a.json');
  assert.equal(profileFilePath(undefined, 'tui', '/home', 'a.json'), '/home/profiles/tui/a.json');
  assert.throws(() => profileFilePath(undefined, '../etc', '/home', 'a.json'), /single path segment/);
});

test('writeAtomicText writes completely, leaves no temp files, and creates parent dirs', t => {
  const dir = makeTemp(t);
  const target = join(dir, 'nested', 'config.json');
  const payload = JSON.stringify({ hello: 'world', padding: 'x'.repeat(8192) });
  writeAtomicText(target, payload);
  assert.equal(readFileSync(target, 'utf8'), payload);
  assert.equal(existsSync(`${target}.tmp.${process.pid}`), false);
});

test('readJsonConfigFile handles missing, valid, corrupt, oversized, and non-file targets safely', t => {
  const dir = makeTemp(t);

  const missing = readJsonConfigFile(join(dir, 'absent.json'), 'policy');
  assert.deepEqual(missing, { exists: false, readable: true, corrupt: false, raw: undefined, warnings: [] });

  const validPath = join(dir, 'valid.json');
  writeFileSync(validPath, '{"schemaVersion":1}');
  const valid = readJsonConfigFile(validPath, 'policy');
  assert.equal(valid.exists, true);
  assert.equal(valid.readable, true);
  assert.equal(valid.corrupt, false);
  assert.deepEqual(valid.raw, { schemaVersion: 1 });

  const brokenPath = join(dir, 'broken.json');
  writeFileSync(brokenPath, '{broken');
  const broken = readJsonConfigFile(brokenPath, 'policy');
  assert.equal(broken.exists, true);
  assert.equal(broken.readable, true);
  assert.equal(broken.corrupt, true);
  assert.match(broken.warnings[0], /not valid JSON/);

  const bigPath = join(dir, 'big.json');
  writeFileSync(bigPath, JSON.stringify({ s: 'a'.repeat(2048) }));
  const tooBig = readJsonConfigFile(bigPath, 'policy', { maxBytes: 512 });
  assert.equal(tooBig.exists, true);
  assert.equal(tooBig.readable, false);
  assert.equal(tooBig.corrupt, true);
  assert.match(tooBig.warnings[0], /exceeds 512 bytes/);

  const subdir = join(dir, 'as-dir.json');
  mkdirSync(subdir);
  const nonFile = readJsonConfigFile(subdir, 'policy');
  assert.equal(nonFile.exists, true);
  assert.equal(nonFile.readable, false);
  assert.equal(nonFile.corrupt, true);
  assert.match(nonFile.warnings[0], /not a regular file/);
});

test('removeConfigFile removes files, ignores ENOENT, and surfaces EISDIR', t => {
  const dir = makeTemp(t);
  const file = join(dir, 'target.json');
  writeFileSync(file, '{}');
  removeConfigFile(file);
  assert.equal(existsSync(file), false);

  // Removing a missing file succeeds cleanly.
  removeConfigFile(file);

  // Attempting to remove a directory without recursive surfaces an error.
  const sub = join(dir, 'dir-not-file');
  mkdirSync(sub);
  assert.throws(() => removeConfigFile(sub));
});
