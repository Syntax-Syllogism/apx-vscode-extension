# Dependency overrides

`package.json` cannot hold comments, so the reason for each `glob`/`minimatch` override, and when to drop it, is recorded here. `npm run test:overrides-docs` (part of `pretest`) fails if this table and `package.json` disagree.

## Remaining overrides

| Override key | Dependency | Forced version | Advisory | Why `npm update` does not cover it | Drop when |
| --- | --- | --- | --- | --- | --- |
| `@vscode/test-cli` | `glob` | `14.0.6` | [GHSA-qxr8-q827-836c][glob-ignore] (also [GHSA-3g3m-2fjr-6pw4][glob-abort] under `mocha`) | `@vscode/test-cli` 0.0.15 and `test-exclude` 8.0.0 declare `^13.0.6`, and no 13.x release fixes GHSA-qxr8. `mocha` 11 declares `^10.4.5`. | `@vscode/test-cli`, `mocha` and `test-exclude` all resolve a fixed `glob` from their own ranges. |
| `@vscode/test-cli` | `minimatch` | `11.0.22` | [GHSA-g3hv-75wg-m249][mm-globparts], [GHSA-c859-jr93-m5j4][mm-escape] | npm 10, which CI runs on Node 22, does not apply the two selectors below inside this block. Without the pin it wants `minimatch` 9.0.9 and 10.2.6, and `npm ci` rejects the lockfile. | CI runs npm 11 or later, or `@vscode/test-cli`, `mocha` and `test-exclude` accept `minimatch` 11.0.8 or later. |
| `@vscode/vsce` | `minimatch` | `11.0.22` | [GHSA-g3hv-75wg-m249][mm-globparts], [GHSA-c859-jr93-m5j4][mm-escape] | `@vscode/vsce` 4.1.1 declares `^10.2.6`, and no 10.x release is fixed. The publish tree in `.github/vsce` has no `minimatch@^10` selector, so it relies on this pin. | `@vscode/vsce` accepts `minimatch` 11.0.8 or later. |
| `minimatch@^9` | `minimatch` | `11.0.22` | [GHSA-g3hv-75wg-m249][mm-globparts], [GHSA-c859-jr93-m5j4][mm-escape] | `mocha` 11 declares `^9.0.5`, and no 9.x release is fixed. | Nothing in the lockfile declares `minimatch` `^9`. |
| `minimatch@^10` | `minimatch` | `11.0.22` | [GHSA-g3hv-75wg-m249][mm-globparts], [GHSA-c859-jr93-m5j4][mm-escape] | `eslint`, `@eslint/config-array`, `@typescript-eslint/typescript-estree`, `@vscode/test-cli` and `test-exclude` declare `^10` ranges at their locked versions, and no 10.x release is fixed. | Nothing but `@vscode/vsce` (pinned above) declares `minimatch` `^10`. Newer releases of the ESLint packages already declare `^11`. |

All four advisories are moderate severity. The `@vscode/vsce` override is repeated in `.github/vsce/package.json` (see the publish vsce parity check in [Running Tests](testing.md#running-tests)).

The top-level `diff`, `serialize-javascript` and `katex` overrides are not covered by this table.

## How the overrides combine

An override under `@vscode/test-cli` applies to its whole dependency subtree, including `mocha` and `c8` > `test-exclude`, so those two need no block of their own. The `minimatch@^9` and `minimatch@^10` selectors apply across the root tree. Inside a package block this depends on the npm version: npm 11 applies them there and npm 10 does not, so check an override change with the npm that CI uses (Node 22).

Do not add a block for `mocha` or `test-exclude` without a `glob` pin. Such a block replaces the inherited `glob` rule for that package, which then falls back to its declared range.

A `mocha` installed outside `@vscode/test-cli` (for example, as a new direct dev dependency) does not get the `glob` pin. Run `npm audit` after adding one.

## Checking whether an override can go

1. Remove the key from `package.json`, and delete a package's block if that empties it. For `@vscode/vsce`, do the same in `.github/vsce/package.json`, including its `overrides` object if nothing is left in it.
2. Run `npm install --ignore-scripts`, then `npm audit` and `npm ls glob minimatch --all`. Then run `npm ci --ignore-scripts` with Node 22: npm 11 can accept a lockfile that npm 10 rejects.
3. For `@vscode/vsce`, also regenerate and audit the isolated publish tree. The selectors can hide a needed `@vscode/vsce` pin in the root tree, but not in this one:

   ```sh
   npm install --prefix .github/vsce --package-lock-only --ignore-scripts
   npm audit --prefix .github/vsce
   npm ls --prefix .github/vsce --package-lock-only glob minimatch --all
   ```

4. If an advisory returns in either tree, restore the pin and the lockfiles. Otherwise remove its row from the table above now, because `npm test` checks the table first.
5. Run `npm run check-types`, `npm run lint`, `npm run check:vsce-parity`, `xvfb-run -a npm test`, `npm run package:vsix` and `xvfb-run -a npm run smoke:vsix -- <file>.vsix`. If any fails, restore the pin, the lockfiles and the row.

[glob-ignore]: https://github.com/advisories/GHSA-qxr8-q827-836c
[glob-abort]: https://github.com/advisories/GHSA-3g3m-2fjr-6pw4
[mm-globparts]: https://github.com/advisories/GHSA-g3hv-75wg-m249
[mm-escape]: https://github.com/advisories/GHSA-c859-jr93-m5j4
