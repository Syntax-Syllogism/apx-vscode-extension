# Change Log

All notable changes to the "apx-ext" extension will be documented in this file.

Check [Keep a Changelog](http://keepachangelog.com/) for recommendations on how to structure this file.

## [Unreleased]

## [0.5.0] - 2026-12-29

### Changed

- Updated the bundled `apx-core` engine from 0.5.0 to 0.7.0 (adds DI-risk exclusions, eight more entry-point interfaces, `removalGroups`, concurrency options, and paired-test manifest fixes)
- Drop the build-toolchain `glob`/`minimatch` overrides that have no effect and document why the rest remain

### Fixed

- Input gathering now cancels when the chosen output folder is outside the project, instead of writing to the default folder
- Extension activation now matches root-only project discovery, so nested `.sf/config.json` files no longer trigger activation
- Preferred Salesforce orgs are now resolved per project
- The VSIX now ships only runtime files, and packaging fails when referenced icons are missing or build output is stale

## [0.4.0] - 2026-12-24

### Added

- The dead-code report lists the classes left out of a destructive manifest, and what still refers to each

### Changed

- Updated the bundled apx-core engine to 0.5.0
- Apex type names and prefixes with consecutive or trailing underscores (such as `Foo__Bar`, `Foo_`, and `ax_`) are now rejected; Apex does not allow them, but earlier versions accepted them

### Fixed

- Dead-code analysis no longer proposes deleting classes that are reached only through `PlatformEvents_Subscription__mdt`, or through an entry-point interface inherited from a parent class
- Truncated dependency data no longer lets dead-code analysis delete tests that cover live classes
- A test shared by several unused classes no longer keeps them all alive
- Long object names no longer block domain and unit-of-work generation

### Security

- Patched vulnerable transitive dependencies

## [0.3.1] - 2026-12-15

### Changed

- Pinned the in-process apx-core engine to version 0.4.1

## [0.3.0] - 2026-11-30

### Fixed

- Updated the bundled apx-core engine to 0.4.0 and resolved outstanding extension tech debt

## [0.2.2] - 2026-11-23

### Fixed

- Package repository links now point to the apx-vscode-extension repository

## [0.2.1] - 2026-11-17

### Changed

- Updated dependencies

## [0.2.0] - 2026-10-01

### Changed

- Commands now run [`@syntax-syllogism/apx-core`](https://github.com/Syntax-Syllogism/apx-core) in process instead of spawning `sf apx`. The Salesforce CLI and the apx plugin are no longer required; orgs are read through `@salesforce/core` (log in once with `sf org login web` or any Salesforce tool).
- Generation previews the planned files in the `Apx` output channel and asks before writing: **Apply**, or **Overwrite all** / **Skip existing** when files already exist. Unsaved open editors that would be overwritten are listed in the prompt.
- Inputs come from apx-core's option schemas and are validated before running; an invalid answer is reported and asked again.
- Cancellable progress notifications report each step; an expired org session is refreshed and retried once.
- Minimum VS Code version raised to 1.125 (Node 22 extension host).
- Remembered prompt values are now keyed `apx.last.<descriptorId>.<optionKey>`, so values remembered by 0.1.x are not reused.

### Added

- `SF Apx: Find Dead Code` (`apx.dead`) in a new Analyze group: classifies Apex classes as dead, test-only, test-of-dead or retained, and writes a destructive-changes manifest only after confirmation. Nothing is deployed from VS Code.

### Removed

- The `sf` process runner, CLI detection, vendored oclif manifest and `gen:commands` codegen. `npm run sync:contributes` keeps `package.json` in sync with apx-core.

### Notes

- The in-process speedup over 0.1.0 has not been measured yet (needs a scratch org).

## [0.1.0] - 2026-07-13

### Fixed

- Make sidebar and marketplace icons legible

## [0.1.0]

### Added

- Initial release — extracted from jawn-vscode-extension v0.1.6. Ships the AEP Generation half of jawn-vscode-extension's command set as a standalone extension targeting the `@syntax-syllogism/apx` Salesforce CLI plugin: `SF Apx: Generate (Multiple)`, `Generate Selector`, `Generate Domain`, `Generate Service`, `Generate Unit of Work`, `Selector Method`, `Selector Field Injection`, `Generate Action`, and `Generate Criteria`.
