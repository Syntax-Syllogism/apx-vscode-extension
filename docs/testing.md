# Testing Guide

This extension uses VS Code's test infrastructure (`@vscode/test-cli`) and Mocha.

## Running Tests

```bash
npm test                # runs parity checks, cleans out/, compiles tests, builds bundle, runs both hosts
xvfb-run -a npm test    # on headless Linux
npm run watch-tests     # recompile tests on change
npm run pretest         # prepare once before running individual labels
npm run test:min        # engine-floor VS Code only (currently 1.125.0)
npm run test:stable     # current stable VS Code only
npm run test:vscode-floor # Node tests for engine-floor parity
npm run check:vscode-floor # checks package.json, types, test min and smoke versions agree
npm run test:vsce-parity   # Node tests for publish vsce lockfile and override parity
npm run check:vsce-parity  # checks .github/vsce lockfile and overrides match the root package
npm run test:overrides-docs # checks the docs/dependencies.md table against package.json
```

`.vscode-test.mjs` runs `out/test/**/*.test.js` on both minimum and stable VS Code. The label scripts require compiled output; `npm test` runs `pretest` automatically. Lint and no-emit type checking are separate checks (`npm run lint`, `npm run check-types`); Markdown is checked with `npm run lint:md`.

`scripts/vscode-engine.mjs` enforces that `engines.vscode`, the exact `@types/vscode` devDependency, the `.vscode-test.mjs` `min` host and `scripts/smoke-vsix.mjs` all agree on the same floor. `npm run check:vscode-floor` runs before `npm test` via `pretest`, and CI runs `npm run test:vscode-floor` directly.

`scripts/vsce-parity.mjs` checks that the `.github/vsce` lockfile's `@vscode/vsce` version and its `@vscode/vsce` override pins match root `package-lock.json` and `package.json`; having no `@vscode/vsce` block in either file also passes. See [dependency overrides](dependencies.md). `npm run test:vsce-parity` runs in `pretest`, and CI runs `npm run check:vsce-parity` directly.

The minimum host reports Node 24.15.0, above bundled undici's >=22.19.0 requirement. A regression logs that dependency's declared floor and checks the host's Node major/minor version against 22.19. Node typings stay on 22.x.

For packaged-extension verification, see [packaging.md](packaging.md).

## Test Structure

```
src/test/
  extension.test.ts   # activation, registry, gatherInputs and command runner (apx-core stubbed)
  pickers.test.ts     # org/folder/output-directory pickers and the tree view
  regressions.test.ts # org service, orchestration, retry, validation, cancellation, runtime
  vsixContents.test.ts # check-vsix-contents script: inputs mode, --vsix archive mode, CLI args
  helpers.ts          # VS Code API overrides and in-memory fakes
```

## Key Test Patterns

### Loading apx-core

Tests load the real module with `loadApxCore()` and build the registry with `buildCommands(core)`. That keeps registry tests honest against the pinned apx-core.

### Stubbing apx-core

Runner tests spread the real module and replace only what they need:

```typescript
const core = {
  ...real,
  renderGenerationResult: () => ['APPLIED'],
  useCases: {
    ...real.useCases,
    'generate-selector': {
      ...real.useCases['generate-selector'],
      plan: async () => preview,
      apply: async (_conn, plan, ctx) => { applied.push({ plan, overwrite: ctx.overwrite }); return {}; },
    },
  },
} as unknown as ApxCore;
```

The descriptor (and its `optionsSchema`) stays real, so the runner's `safeParse` still runs.

### Stubbing org access and VS Code UI

`RunnerDeps` takes a fake `OrgService` (recording `connect` / `invalidate` calls), a fake `login` action that records calls, and fake `showInformationMessage` / `showWarningMessage` / `showErrorMessage` functions that record their arguments and answer modals. `withProgress` calls the task immediately with a no-op progress and an uncancelled token.

`gatherInputs` tests pass a fake `InputApi` whose input box answers are keyed by input label. `MemoryMemento` backs `LastValueStore`.

Picker tests override `vscode.window.showQuickPick`, `createQuickPick`, `showOpenDialog`, `showWarningMessage` and `vscode.workspace.workspaceFolders` with the helpers in `helpers.ts`, restoring them afterwards. The org service test uses the real `ConfigAggregator` against a temporary `.sf/config.json` in an isolated temporary `HOME`, with only auth/state stubbed.

## What Is Covered

- Activating the extension registers a handler for every `commandTable` command id.
- The registry matches `commandDescriptors` (ids, kinds, org inputs per `requiresOrg`).
- `package.json` `contributes.commands` matches the descriptors and `commandTable`.
- Every apx-core use case has the shape the command runner expects.
- No extension source uses `child_process` or `cross-spawn`; the host runs Node 22+.
- `package.json` activation events are exactly `workspaceContains:sfdx-project.json` and `onView:apxCommands`, matching root-only project discovery.
- The CI workflow contract: the production bundle is built once, after the tests, and packaging runs without the `vscode:prepublish` hook.
- `findProjectRoots` keeps only folders that contain `sfdx-project.json` and does not discover a nested project.
- `gatherInputs`: required org cancel, optional org "(none)", no org prompt for org-less commands, schema failure re-prompts, explicit top-level booleans with dependent options asked only when their parent is enabled, per-project org last-value scoping with project-default fallback, memento key format.
- `gatherInputs` cancels when a required or optional output folder is rejected.
- `pickOrg`: accepting while busy is ignored until items load, hiding resolves as cancelled and disposes, optional orgs append the `(none)` item returning `NO_ORG`, and a username preference prioritizes its aliased org choice.
- Runner: Apply modal for new files; Overwrite all / Skip existing pass the matching `overwrite` with the same preview; Cancel writes nothing; manual-steps-only plans show no modal; cancellation is not an error; `describeError` surfacing; auth retry; the injected login action runs for **Log In**; Dead Code report and manifest written only on Write.
- `overwriteDetail` lists dirty editors; pickers and tree grouping.
- Real `ConfigAggregator` tests cover project-scoped `.sf/config.json` defaults with global fallback; injected Salesforce-core tests cover fresh aliases, username-keyed connection caching and invalidation.
- Injected `runCommand` tests cover login, multi-root selection, load errors and missing definitions.
- Regression tests cover retryable loads, project-root propagation to dependent folders, validation at the fifth re-entry and exhaustion, cancellation during apply, and visible auth hints. Runner tests also cover stale-manifest warnings.
- `scripts/vsce-parity.test.mjs` covers matching overrides, a differing pin, a differing lockfile version, override blocks missing on one or both sides and the current repository configuration.
- `scripts/overrides-docs.test.mjs` checks that every `glob`/`minimatch` override is listed with its pinned version in [dependencies.md](dependencies.md).
- `src/test/vsixContents.test.ts` covers `check-vsix-contents`: the allowed runtime file list, rejection of unexpected, missing and duplicate or unsafe entries, archived manifest checks, icon extraction, argument parsing, and the `--vsix` CLI with and without a checkout `package.json`.

## Manual Testing

Some behaviour needs a real org and the Extension Development Host: progress phases on a large org, cancelling Dead Code midway, generated files byte-for-byte against `sf apx generate …`, and running with `sf` removed from `PATH`.

## Debugging Tests

Use `test.only(...)` and run `npm test`, or run the tests from VS Code's Testing view with the Extension Test Runner.
