import { execFileSync } from 'node:child_process';

export function assertContents(files) {
  const allowed = /^(?:package\.json|README\.md|CHANGELOG\.md|LICENSE|(?:dist|media)\/.+)$/;
  const unexpected = files.filter((file) => !allowed.test(file));
  if (unexpected.length) { throw new Error(`Unexpected VSIX files:\n${unexpected.join('\n')}`); }
  for (const required of ['package.json', 'README.md', 'CHANGELOG.md', 'LICENSE', 'dist/extension.js']) {
    if (!files.includes(required)) { throw new Error(`Missing VSIX file: ${required}`); }
  }
}
const files = execFileSync('npx', ['--no-install', 'vsce', 'ls', '--no-dependencies'], { encoding: 'utf8' }).trim().split(/\r?\n/);
assertContents(files);
console.log(`Verified ${files.length} VSIX files`);
