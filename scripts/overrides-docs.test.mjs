import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describe, it } from 'node:test';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

/**
 * `glob`/`minimatch` pins at any level: inside per-package blocks, bare, or as
 * range selectors. Other pins are not tracked in the table.
 */
function declaredOverrides(overrides, block) {
  return Object.entries(overrides)
    .flatMap(([key, value]) => {
      if (typeof value === 'object') return declaredOverrides(value, key);
      const name = /^(glob|minimatch)(?=@|$)/.exec(key)?.[1];
      return name ? [`${block ?? key} ${name} ${value}`] : [];
    })
    .sort();
}

function documentedOverrides() {
  const row = /^\| `([^`]+)` \| `([^`]+)` \| `([^`]+)` \|/gm;
  return [...read('docs/dependencies.md').matchAll(row)]
    .map(([, key, dependency, version]) => `${key} ${dependency} ${version}`)
    .sort();
}

describe('dependency override docs', () => {
  it('lists every glob/minimatch override with its pinned version', () => {
    const { overrides } = JSON.parse(read('package.json'));
    assert.deepEqual(documentedOverrides(), declaredOverrides(overrides));
  });

  it('tracks only glob/minimatch pins, including bare top-level ones', () => {
    const overrides = {
      glob: '1.0.0',
      'minimatch@^9': '2.0.0',
      'glob-parent': '3.0.0',
      diff: '4.0.0',
      mocha: { minimatch: '5.0.0', diff: '6.0.0' },
    };
    assert.deepEqual(declaredOverrides(overrides), [
      'glob glob 1.0.0',
      'minimatch@^9 minimatch 2.0.0',
      'mocha minimatch 5.0.0',
    ]);
  });
});
