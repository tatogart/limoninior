import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const chunkSize = 128 * 1024;
const leftBuffer = Buffer.allocUnsafe(chunkSize);
const rightBuffer = Buffer.allocUnsafe(chunkSize);

function stat(file) {
  try { return fs.lstatSync(file, { throwIfNoEntry: false }); }
  catch (error) {
    if (error.code !== 'ENOTDIR') throw error;
    return undefined;
  }
}

function shareable(relative) {
  return relative !== '.env' && !relative.startsWith('data/.') &&
    !path.basename(relative).startsWith('limoninior.db');
}

function identical(left, right, info, compareOwner) {
  const other = stat(right);
  if (!info?.isFile() || !other?.isFile() || info.size !== other.size ||
      info.mode !== other.mode || Math.abs(info.mtimeMs - other.mtimeMs) > 1 ||
      (compareOwner && (info.uid !== other.uid || info.gid !== other.gid))) return false;
  if (fs.realpathSync(right) !== right) return false;
  if (info.ino === other.ino && info.dev === other.dev) return true;
  const a = fs.openSync(left, 'r');
  try {
    const b = fs.openSync(right, 'r');
    try {
      for (let offset = 0; offset < info.size; offset += chunkSize) {
        const length = Math.min(chunkSize, info.size - offset);
        if (fs.readSync(a, leftBuffer, 0, length, offset) !== length ||
            fs.readSync(b, rightBuffer, 0, length, offset) !== length ||
            !leftBuffer.subarray(0, length).equals(rightBuffer.subarray(0, length))) return false;
      }
      return true;
    } finally { fs.closeSync(b); }
  } finally { fs.closeSync(a); }
}

export function completeBackups(root, app) {
  if (!stat(root)?.isDirectory()) return [];
  const backups = [];
  for (const item of fs.readdirSync(root, { withFileTypes: true })) {
    if (!item.isDirectory() || !item.name.startsWith('nova-')) continue;
    const directory = path.join(root, item.name);
    const manifest = path.join(directory, 'manifest.json');
    if (!stat(manifest)?.isFile()) continue;
    try {
      const info = JSON.parse(fs.readFileSync(manifest, 'utf8'));
      const installation = path.join(directory, 'installation');
      if (info.complete === true && info.app === app && stat(installation)?.isDirectory()) {
        backups.push({ installation, time: stat(manifest).mtimeMs });
      }
    } catch { /* Leave unfamiliar or incomplete backups untouched. */ }
  }
  return backups.sort((a, b) => a.time - b.time).map(backup => backup.installation);
}

export function copyInstallation(app, destination, previous) {
  fs.cpSync(app, destination, {
    recursive: true, preserveTimestamps: true, verbatimSymlinks: true, mode: fs.constants.COPYFILE_FICLONE,
    filter(source, target) {
      if (!previous) return true;
      const relative = path.relative(app, source).split(path.sep).join('/');
      if (!shareable(relative)) return true;
      const candidate = path.join(previous, relative);
      const info = stat(source);
      if (!identical(source, candidate, info, false)) return true;
      // Link only to a sealed backup. Rollback always copies into the live installation.
      try { fs.linkSync(candidate, target); return false; }
      catch (error) {
        if (['EXDEV', 'EMLINK', 'EPERM', 'ENOTSUP'].includes(error.code)) return true;
        throw error;
      }
    },
  });
}

export function compactBackups(root, app) {
  const backups = completeBackups(root, app);
  const marker = path.join(root, '.deduplicated-v1');
  if (!backups.length || stat(marker)) return { linked: 0, temporaryCopies: 0 };
  let linked = 0, temporaryCopies = 0;
  function walk(directory, current, previous) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const file = path.join(directory, entry.name);
      if (entry.isDirectory()) { walk(file, current, previous); continue; }
      if (!entry.isFile()) continue;
      const relative = path.relative(current, file).split(path.sep).join('/');
      if (!shareable(relative)) continue;
      const other = path.join(previous, relative);
      const info = stat(file);
      if (!identical(file, other, info, true)) continue;
      const existing = stat(other);
      if (info.dev === existing.dev && info.ino === existing.ino) continue;
      const temporary = path.join(directory, '.dedup-' + randomUUID());
      try {
        fs.linkSync(other, temporary);
        fs.renameSync(temporary, file);
        linked++;
      } catch (error) {
        if (!['EXDEV', 'EMLINK', 'EPERM', 'ENOTSUP'].includes(error.code)) throw error;
      } finally { fs.rmSync(temporary, { force: true }); }
    }
  }
  for (let i = 1; i < backups.length; i++) walk(backups[i], backups[i], backups[i - 1]);
  for (const installation of backups) {
    // The full pre-release DB remains inside installation/data. This was a worked-on rehearsal copy.
    const rehearsal = path.join(path.dirname(installation), 'migration-test.db');
    if (stat(rehearsal)?.isFile()) {
      fs.rmSync(rehearsal);
      temporaryCopies++;
    }
  }
  if (backups.length > 1) fs.writeFileSync(marker, '', { flag: 'wx', mode: 0o600 });
  return { linked, temporaryCopies };
}
