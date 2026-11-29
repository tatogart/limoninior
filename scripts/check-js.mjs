import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
const root = path.resolve(import.meta.dirname, '..');
function files(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    const filename = path.join(directory, entry.name);
    return entry.isDirectory() ? files(filename) : /\.(m?js)$/.test(entry.name) ? [filename] : [];
  });
}
let count = 0, failed = 0;
for (const directory of ['server', 'public/js', 'beta', 'scripts', 'tests', 'examples', 'public/sdk']) {
  for (const filename of files(path.join(root, directory))) {
    const result = spawnSync(process.execPath, ['--check', filename], { encoding: 'utf8' });
    count++;
    if (result.status !== 0 || result.error) {
      failed++; console.error(path.relative(root, filename)); console.error(result.stderr || result.error?.message);
    }
  }
}
console.log(`Checked ${count} JavaScript files; ${failed} errors.`);
if (failed) process.exitCode = 1;
