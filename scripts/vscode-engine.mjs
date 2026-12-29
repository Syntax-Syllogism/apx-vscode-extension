import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const defaultRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ENGINE_FLOOR_PATTERN = /^\^?(\d+\.\d+\.\d+)$/;
let importCounter = 0;

function formatValue(value) {
  return value === undefined ? 'missing' : JSON.stringify(value);
}

async function importFresh(filePath) {
  importCounter += 1;
  return import(`${pathToFileURL(filePath).href}?v=${importCounter}`);
}

/**
 * Extracts the exact VS Code version floor from package.json engines.vscode.
 * Accepts `^X.Y.Z` or `X.Y.Z` and rejects looser or malformed ranges.
 */
export function parseVscodeEngineFloor(range) {
  if (typeof range !== 'string') {
    throw new Error('package.json engines.vscode must be a string (e.g. "^1.125.0").');
  }
  const match = ENGINE_FLOOR_PATTERN.exec(range.trim());
  if (!match) {
    throw new Error(
      `package.json engines.vscode must be "^X.Y.Z" or "X.Y.Z", got ${formatValue(range)}.`
    );
  }
  return match[1];
}

/**
 * Reads package.json under `root` and returns the VS Code engine floor.
 */
export function getVscodeEngineFloor(root = defaultRoot) {
  const pkgPath = join(root, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  return parseVscodeEngineFloor(pkg.engines?.vscode);
}

/**
 * Verifies that engines.vscode, devDependencies["@types/vscode"],
 * the .vscode-test.mjs "min" entry, and the VSIX smoke test version all agree.
 */
export function checkVscodeEngineParity({ pkg, vscodeTestConfig, smokeVersion }) {
  const errors = [];
  let floor;
  try {
    floor = parseVscodeEngineFloor(pkg?.engines?.vscode);
  } catch (err) {
    return { ok: false, floor: undefined, errors: [err.message] };
  }

  const typesVersion = pkg?.devDependencies?.['@types/vscode'];
  if (typesVersion !== floor) {
    errors.push(
      `devDependencies["@types/vscode"] is ${formatValue(typesVersion)}, expected exact "${floor}" to match engines.vscode (${formatValue(pkg.engines.vscode)}).`
    );
  }

  const configs = Array.isArray(vscodeTestConfig)
    ? vscodeTestConfig
    : (vscodeTestConfig ? [vscodeTestConfig] : []);
  const minConfigs = configs.filter((entry) => entry?.label === 'min');
  if (minConfigs.length !== 1) {
    errors.push(
      `.vscode-test.mjs must define exactly one config with label "min", found ${minConfigs.length}.`
    );
  } else if (minConfigs[0].version !== floor) {
    errors.push(
      `.vscode-test.mjs "min" version is ${formatValue(minConfigs[0].version)}, expected "${floor}" to match engines.vscode (${formatValue(pkg.engines.vscode)}).`
    );
  }

  if (smokeVersion !== floor) {
    errors.push(
      `scripts/smoke-vsix.mjs VS Code version is ${formatValue(smokeVersion)}, expected "${floor}" to match engines.vscode (${formatValue(pkg.engines.vscode)}).`
    );
  }

  return { ok: errors.length === 0, floor, errors };
}

/**
 * Loads package.json, .vscode-test.mjs, and scripts/smoke-vsix.mjs from `root`
 * and checks parity across all of them.
 */
export async function checkRepoVscodeEngineParity(root = defaultRoot) {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const vscodeTestModule = await importFresh(join(root, '.vscode-test.mjs'));
  const smokeModule = await importFresh(join(root, 'scripts/smoke-vsix.mjs'));
  const smokeOptions = smokeModule.createSmokeRunTestsOptions?.({
    scratch: join(root, '.vscode-floor-check-unused'),
    projectRoot: root,
  });
  return checkVscodeEngineParity({
    pkg,
    vscodeTestConfig: vscodeTestModule.default,
    smokeVersion: smokeOptions?.version,
  });
}
