# Testing Guide

This extension uses VS Code's test infrastructure (`@vscode/test-cli`) and Mocha.

## Running Tests

```bash
npm test                # cleans out/, compiles tests, builds the bundle, runs both hosts
xvfb-run -a npm test    # on headless Linux
npm run watch-tests     # recompile tests on change
npm run pretest         # prepare once before running individual labels
npm run test:min        # VS Code 1.125.0 only
npm run test:stable     # current stable VS Code only
```

`.vscode-test.mjs` runs `out/test/**/*.test.js` on both minimum and stable VS Code. The label scripts require compiled output; `npm test` runs `pretest` automatically. Lint and no-emit type checking are separate checks (`npm run lint`, `npm run check-types`); Markdown is checked with `npm run lint:md`.

The minimum host reports Node 24.15.0, above bundled undici's >=22.19.0 requirement. A regression logs that dependency's declared floor and checks the host's Node major/minor version against 22.19. Node typings stay on 22.x.

For packaged-extension verification, see [packaging.md](packaging.md).

## Test Structure

```
src/test/
  extension.test.ts   # registry, gatherInputs and command runner (apx-core stubbed)
  pickers.test.ts     # org/folder/output-directory pickers and the tree view
  regressions.test.ts # org service, orchestration, retry, validation, cancellation, runtime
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

`RunnerDeps` takes a fake `OrgService` (recording `connect` / `invalidate` calls) and fake `showInformationMessage` / `showWarningMessage` / `showErrorMessage` functions that record their arguments and answer modals. `withProgress` calls the task immediately with a no-op progress and an uncancelled token.

`gatherInputs` tests pass a fake `InputApi` whose input box answers are keyed by input label. `MemoryMemento` backs `LastValueStore`.

Picker tests override `vscode.window.showQuickPick`, `showOpenDialog`, `showWarningMessage` and `vscode.workspace.workspaceFolders` with the helpers in `helpers.ts`, restoring them afterwards.

## What Is Covered

- The registry matches `commandDescriptors` (ids, kinds, org inputs per `requiresOrg`).
- `package.json` `contributes.commands` matches the descriptors and `commandTable`.
- No extension source uses `child_process` or `cross-spawn`; the host runs Node 22+.
- `gatherInputs`: required org cancel, optional org "(none)", no org prompt for org-less commands, schema failure re-prompts, explicit booleans and dependent options, memento key format.
- Runner: Apply modal for new files; Overwrite all / Skip existing pass the matching `overwrite` with the same preview; Cancel writes nothing; manual-steps-only plans show no modal; cancellation is not an error; `describeError` surfacing; auth retry; Dead Code report and manifest written only on Write.
- `overwriteDetail` lists dirty editors; pickers and tree grouping.
- Injected Salesforce-core tests cover project defaults with global fallback, fresh aliases, username-keyed connection caching and invalidation.
- Injected `runCommand` tests cover login, multi-root selection, load errors and missing definitions.
- Regression tests cover retryable loads, project-root propagation to dependent folders, validation at the fifth re-entry and exhaustion, cancellation during apply, and visible auth hints. Runner tests also cover stale-manifest warnings.

## Manual Testing

Some behaviour needs a real org and the Extension Development Host: progress phases on a large org, cancelling Dead Code midway, generated files byte-for-byte against `sf apx generate …`, and running with `sf` removed from `PATH`.

## Debugging Tests

Use `test.only(...)` and run `npm test`, or run the tests from VS Code's Testing view with the Extension Test Runner.
