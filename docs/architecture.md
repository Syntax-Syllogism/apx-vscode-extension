# Architecture Overview

Apx is a VS Code extension that runs [`@syntax-syllogism/apx-core`](https://github.com/Syntax-Syllogism/apx-core) use cases in process: Apex Enterprise Pattern generation and dead-code analysis. apx-core is the same library the `sf apx` CLI plugin uses, so the extension and the CLI produce the same files and reports. The extension never spawns `sf`.

## High-Level Flow

When a user executes an Apx command from the Command Palette or sidebar:

1. **Activation** — `activate()` creates the output channel, the org service, and the tree view. apx-core is loaded in the background at activation, and the command registry is built once it resolves; `@salesforce/core` is loaded lazily on first org use. The tree fills in once apx-core resolves.
2. **Project root** — The workspace folder containing `sfdx-project.json` is used (with a picker when there are several). Without one, the command stops with an error before any prompting.
3. **Input gathering** — Inputs are derived from the use case's zod options schema and `uiHints`, collected through VS Code pickers, and validated with `safeParse` (invalid fields are asked again).
4. **Execution** — The runner calls the use case directly with a `@salesforce/core` `Connection` when an org is selected, an `AbortSignal`, and a progress callback.
5. **Feedback** — Write use cases show a file preview and an Apply / Overwrite modal before writing. Read use cases write their report to the `Apx` output channel.

## Components

### Extension Entry Point (`src/extension.ts`)

- Registers one VS Code command per entry in `commandTable` and delegates to `runCommand`.
- Builds and caches the registry, then refreshes the sidebar. A failed initialization offers **Retry** and **Show Output**; rejected loads are cleared so a later attempt can succeed.

### Command Orchestration (`src/commands/runCommand.ts`)

- `runCommand(deps, commandId)` takes an apx-core descriptor id and injectable UI, workspace, org service, registry, runner, store and output dependencies.
- Finds workspace roots containing `sfdx-project.json` (`findProjectRoots`) and asks which to use when there are several.
- Lists orgs once per command under a loading notification, scoped to the chosen project, and reuses that result for the empty-org check and picker. Org-less commands skip listing.
- For commands whose org is `required`, checks that at least one org is authorized and otherwise offers a terminal running `sf org login web` through `login` in `src/core/login.ts`. The runner receives the same login action through its dependencies and uses it after auth errors.
- Wires `gatherInputs` → `CommandRunner.run`. Missing command definitions are logged; command failures offer **Show Output**.

### Core Loading (`src/core/load.ts`, `src/core/orgService.ts`, `src/core/login.ts`)

- `loadApxCore()` and `loadSfCore()` cache successful dynamic imports through `retryableLoader`; concurrent callers share the in-flight promise, and failures clear it for retry. esbuild bundles both packages into the shipping extension.
- `login(window = vscode.window)` opens a terminal and runs `sf org login web`. Command orchestration and the runner use it without the runner depending on the command layer.
- `createOrgService(load = loadSfCore)` accepts an injectable loader. `listOrgs(projectRoot?)` refreshes Salesforce state and project-scoped config, resolves the configured `target-org` alias, and marks default and expired authorizations while omitting errored entries.
- Alias resolution refreshes Salesforce state each time. Connections are cached by resolved username; `invalidate(aliasOrUsername)` removes that username's cached connection.

### Command Registry (`src/registry/`)

- `commandTable.ts` maps apx-core descriptor ids to VS Code command ids, titles and sidebar subgroups. It is pure data so `scripts/sync-contributes.mjs` can load it.
- `commands.ts` builds `CommandDef[]` from `core.commandDescriptors` and `core.uiHints(schema)`.

See [command-registry.md](command-registry.md).

### Input System (`src/input/`)

- `gatherInputs` walks a command's inputs, dispatching each kind (org, folder, file, enum, string, multiString, boolean) to a picker behind the `InputApi` seam.
- Last-value persistence via `LastValueStore` allows quick re-runs.

See [input-system.md](input-system.md).

### Command Runner (`src/runner/commandRunner.ts`, `src/runner/render.ts`)

- Write use cases: `plan` → preview → modal → `apply` with the same preview.
- Read use cases (Dead Code): `run` → report → optional destructive manifest after confirmation.
- Progress, cancellation, a single auth retry, and error reporting through apx-core's `describeError`.
- All user-facing text for previews, results and reports comes from apx-core's renderers; `render.ts` is glue only.

See [command-runner.md](command-runner.md).

### Sidebar Tree View (`src/tree/apxCommandsProvider.ts`)

- Implements `TreeDataProvider<ApxNode>`; `refresh(commands)` fills it once apx-core has loaded.
- Groups follow the descriptor `group` (`AEP Generation`, `Analyze`); AEP commands are nested by subgroup (Pattern Layers, Selector Injection (AT4DX), Domain Processes (AT4DX)).
- Order follows `commandDescriptors` — there is no separately maintained ordering list.

### Last-Value Persistence (`src/util/memento.ts`)

- `LastValueStore` wraps VS Code's workspace Memento.
- Keys are `apx.last.<descriptorId>.<optionKey>` (for example `apx.last.generate-selector.sobject`), with `.<projectRoot>` appended for project-scoped values such as remembered orgs. Values stored by 0.1.x under flag names are no longer read.

## Data Flow

```
User triggers command
         ↓
  runCommand → findProjectRoots + optional project picker
         ↓
  gatherInputs(command, store, api, projectRoot)
    (pickers + optionsSchema.safeParse re-prompts)
         ↓
  CommandRunner.run(command, inputs, projectRoot)
    ├─ orgs.connect(org)        (when an org was chosen)
    ├─ write: plan → renderGenerationPlan → modal → apply → renderGenerationResult
    └─ read:  run → renderDeadCodeReport → [Write manifest?] → writeDeadCodeManifest
```

## Extension Lifecycle

### Activation Events

The extension activates when:

- A workspace folder has `sfdx-project.json` at its root
- The user opens the Apx commands sidebar view

Project discovery (`findProjectRoots`) is also workspace-root only. A project
nested in a subfolder, for example inside a monorepo, is not discovered; open the
project folder itself, or add it as a workspace folder.

### Subscription Management

All event listeners and resources are registered into `context.subscriptions`, so VS Code cleans them up on deactivation.

## Key Design Decisions

### In-Process Core

Running apx-core in the extension host removes the `sf` process startup cost from every command, lets the extension preview files before writing them, and gives structured errors and progress instead of parsed CLI output. The extension requires VS Code 1.125 or later (Node 22+ in the extension host; the minimum test host currently reports Node 24.15.0).

### Descriptors as the Source of Truth

Commands, input kinds, labels and validation come from apx-core. The extension only owns presentation (command ids, titles, subgroups) in `commandTable.ts`, and `npm run sync:contributes` keeps `package.json` in step. A test fails if they drift.

### Input API Abstraction

The `InputApi` interface decouples input logic from VS Code UI, so tests can stub it directly.

### Confirm Before Writing

Generation always previews first. The exact preview the user approved is passed to `apply` — the runner never re-plans. Dead Code writes a destructive manifest only after confirmation and never deploys it.
