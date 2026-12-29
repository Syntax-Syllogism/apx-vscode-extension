import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { runTests } from '@vscode/test-electron';
import { getVscodeEngineFloor } from './vscode-engine.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export function createSmokeRunTestsOptions({ scratch, projectRoot = root }) {
  const home = join(scratch, 'home');
  return {
    version: getVscodeEngineFloor(projectRoot),
    extensionDevelopmentPath: join(scratch, 'extension'),
    extensionTestsPath: join(projectRoot, 'out/smoke/bundle.smoke.js'),
    extensionTestsEnv: {
      APX_SMOKE: '1', APX_SMOKE_EXTENSION: join(scratch, 'extension'),
      HOME: home, USERPROFILE: home, XDG_CONFIG_HOME: home, NODE_PATH: '',
      SF_DISABLE_LOG_FILE: 'true', SFDX_DISABLE_LOG_FILE: 'true',
    },
    launchArgs: ['--no-sandbox', '--disable-extensions', '--skip-welcome', '--skip-release-notes', '--user-data-dir', join(scratch, 'user-data')],
  };
}

export async function runSmokeTest(vsixArg = process.argv[2], projectRoot = root) {
  const scratch = await mkdtemp(join(tmpdir(), 'apx-vsix-'));
  try {
    const vsix = vsixArg ? resolve(vsixArg) : join(scratch, 'extension.vsix');
    if (!vsixArg) {
      execFileSync('npx', ['--no-install', 'vsce', 'package', '--no-dependencies', '-o', vsix], { cwd: projectRoot, stdio: 'inherit' });
    }
    execFileSync('unzip', ['-q', vsix, '-d', scratch], { stdio: 'inherit' });
    const options = createSmokeRunTestsOptions({ scratch, projectRoot });
    await mkdir(options.extensionTestsEnv.HOME);
    await runTests(options);
  } finally { await rm(scratch, { recursive: true, force: true }); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await runSmokeTest();
}
