import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runTests } from '@vscode/test-electron';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const scratch = await mkdtemp(join(tmpdir(), 'apx-vsix-'));
try {
  const vsix = process.argv[2] ? resolve(process.argv[2]) : join(scratch, 'extension.vsix');
  if (!process.argv[2]) {
    execFileSync('npx', ['--no-install', 'vsce', 'package', '--no-dependencies', '-o', vsix], { cwd: root, stdio: 'inherit' });
  }
  execFileSync('unzip', ['-q', vsix, '-d', scratch], { stdio: 'inherit' });
  const home = join(scratch, 'home');
  await mkdir(home);
  await runTests({
    version: '1.125.0',
    extensionDevelopmentPath: join(scratch, 'extension'),
    extensionTestsPath: join(root, 'out/smoke/bundle.smoke.js'),
    extensionTestsEnv: {
      APX_SMOKE: '1', APX_SMOKE_EXTENSION: join(scratch, 'extension'),
      HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, NODE_PATH: '',
      SF_DISABLE_LOG_FILE: 'true', SFDX_DISABLE_LOG_FILE: 'true',
    },
    launchArgs: ['--no-sandbox', '--disable-extensions', '--skip-welcome', '--skip-release-notes', '--user-data-dir', join(scratch, 'user-data')],
  });
} finally { await rm(scratch, { recursive: true, force: true }); }
