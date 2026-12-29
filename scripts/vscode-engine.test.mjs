import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  checkRepoVscodeEngineParity,
  checkVscodeEngineParity,
  getVscodeEngineFloor,
  parseVscodeEngineFloor,
} from './vscode-engine.mjs';

describe('VS Code engine floor parity', () => {
  it('parses caret and exact X.Y.Z floors and rejects looser or malformed ranges', () => {
    assert.equal(parseVscodeEngineFloor('^1.125.0'), '1.125.0');
    assert.equal(parseVscodeEngineFloor('1.125.0'), '1.125.0');
    assert.equal(parseVscodeEngineFloor('  ^1.125.0  '), '1.125.0');

    for (const invalid of [undefined, '', '>=1.125.0', '~1.125.0', '*', '^1.125', '1.125.0-insider']) {
      assert.throws(() => parseVscodeEngineFloor(invalid), /engines\.vscode/);
    }
  });

  it('reads the engine floor from package.json', () => {
    const dir = mkdtempSync(join(tmpdir(), 'apx-engine-floor-'));
    try {
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ engines: { vscode: '^1.125.0' } }));
      assert.equal(getVscodeEngineFloor(dir), '1.125.0');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('passes when package.json, @types/vscode, test min host, and smoke test agree', () => {
    const result = checkVscodeEngineParity({
      pkg: { engines: { vscode: '^1.125.0' }, devDependencies: { '@types/vscode': '1.125.0' } },
      vscodeTestConfig: [
        { label: 'min', version: '1.125.0' },
        { label: 'stable', version: 'stable' },
      ],
      smokeVersion: '1.125.0',
    });
    assert.equal(result.ok, true);
    assert.equal(result.floor, '1.125.0');
    assert.deepEqual(result.errors, []);
  });

  it('passes for an exact engines.vscode floor and single test config object', () => {
    const result = checkVscodeEngineParity({
      pkg: { engines: { vscode: '1.125.0' }, devDependencies: { '@types/vscode': '1.125.0' } },
      vscodeTestConfig: { label: 'min', version: '1.125.0' },
      smokeVersion: '1.125.0',
    });
    assert.equal(result.ok, true);
    assert.deepEqual(result.errors, []);
  });

  it('fails when @types/vscode drifts above the engine floor or uses a range', () => {
    for (const badVersion of ['1.126.0', '^1.125.0', undefined]) {
      const result = checkVscodeEngineParity({
        pkg: {
          engines: { vscode: '^1.125.0' },
          devDependencies: badVersion === undefined ? {} : { '@types/vscode': badVersion },
        },
        vscodeTestConfig: [{ label: 'min', version: '1.125.0' }],
        smokeVersion: '1.125.0',
      });
      assert.equal(result.ok, false);
      assert.equal(result.errors.length, 1);
      assert.match(result.errors[0], /@types\/vscode/);
    }
  });

  it('fails when .vscode-test.mjs min host disagrees or is missing', () => {
    for (const config of [
      [{ label: 'min', version: '1.126.0' }],
      [{ label: 'min', version: 'stable' }],
      [{ label: 'stable', version: 'stable' }],
      [{ label: 'min', version: '1.125.0' }, { label: 'min', version: '1.125.0' }],
    ]) {
      const result = checkVscodeEngineParity({
        pkg: { engines: { vscode: '^1.125.0' }, devDependencies: { '@types/vscode': '1.125.0' } },
        vscodeTestConfig: config,
        smokeVersion: '1.125.0',
      });
      assert.equal(result.ok, false);
      assert.equal(result.errors.length, 1);
      assert.match(result.errors[0], /\.vscode-test\.mjs/);
    }
  });

  it('fails when scripts/smoke-vsix.mjs disagrees or is missing', () => {
    for (const badSmoke of ['1.126.0', 'stable', undefined]) {
      const result = checkVscodeEngineParity({
        pkg: { engines: { vscode: '^1.125.0' }, devDependencies: { '@types/vscode': '1.125.0' } },
        vscodeTestConfig: [{ label: 'min', version: '1.125.0' }],
        smokeVersion: badSmoke,
      });
      assert.equal(result.ok, false);
      assert.equal(result.errors.length, 1);
      assert.match(result.errors[0], /smoke-vsix\.mjs/);
    }
  });

  it('fails with all mismatches reported together', () => {
    const result = checkVscodeEngineParity({
      pkg: { engines: { vscode: '^1.125.0' }, devDependencies: { '@types/vscode': '1.126.0' } },
      vscodeTestConfig: [{ label: 'min', version: '1.124.0' }],
      smokeVersion: '1.127.0',
    });
    assert.equal(result.ok, false);
    assert.equal(result.errors.length, 3);
  });

  it('fails cleanly when engines.vscode is invalid', () => {
    const result = checkVscodeEngineParity({
      pkg: { engines: { vscode: '>=1.125.0' }, devDependencies: { '@types/vscode': '1.125.0' } },
      vscodeTestConfig: [{ label: 'min', version: '1.125.0' }],
      smokeVersion: '1.125.0',
    });
    assert.equal(result.ok, false);
    assert.equal(result.floor, undefined);
    assert.equal(result.errors.length, 1);
    assert.match(result.errors[0], /engines\.vscode/);
  });

  it('passes for the current repository configuration', async () => {
    const result = await checkRepoVscodeEngineParity();
    assert.equal(result.ok, true, result.errors.join('\n'));
    assert.equal(result.floor, '1.125.0');
  });
});
