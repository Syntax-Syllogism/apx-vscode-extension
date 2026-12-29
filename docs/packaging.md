# Packaging and Marketplace

## Bundle and package

`esbuild.js` bundles `src/extension.ts` and its dependencies into CommonJS
`dist/extension.js`. Only `vscode` is external, including when loading apx-core
and Salesforce core through dynamic imports. Production builds are minified
and omit source maps. Build warnings are visible.

```bash
npm run package                              # type-check, lint, production bundle
npm run package:vsix                         # production build, contents check, vsce package --no-dependencies
npm run check:vsix                           # check the files selected by vsce for packaging
npm run check:vsix -- --vsix /path/file.vsix # inspect entries in an existing VSIX archive
```

`.vscodeignore` is an allowlist: a file ships only if a `!` line includes it.
`scripts/check-vsix-contents.mjs` checks two things:

- **Without arguments** it lists the files vsce would package and checks them
  against `package.json`, `README.md`, `CHANGELOG.md`, `LICENSE`,
  `dist/extension.js` and `media/**/*.{png,svg}`. The four root files,
  `dist/extension.js` and the icons named in `package.json` must exist.
- **With `--vsix <path>` (or a positional `<path>`)** it validates the exact
  entry names directly from length-delimited ZIP Central Directory and Local
  File Header records (rejecting embedded NUL bytes, invalid UTF-8, header name
  mismatches, multi-disk/ZIP64 headers and truncated or trailing archive bytes),
  verifies entry payloads and CRCs with `unzip -tqq`, and reads icon references
  from the archived `extension/package.json` via `unzip -p` (never from the
  checkout's `package.json`), without importing `@vscode/vsce` or installing
  project dependencies. It requires
  `[Content_Types].xml`, `extension.vsixmanifest`, `extension/package.json`,
  `extension/readme.md`, `extension/changelog.md`, `extension/LICENSE.txt`,
  `extension/dist/extension.js` and the icons named in the archived
  `extension/package.json` under `extension/`, and allows only
  `extension/media/**/*.{png,svg}` alongside them. Missing, unreadable, corrupt,
  empty, duplicate or unexpected entries, and invalid manifests or icon paths,
  fail the check.

It runs in `npm run package:vsix`, in CI and in both Marketplace build and
publish jobs. To ship a new kind of file, update both `.vscodeignore` and the
script.

## Isolated VSIX smoke test

```bash
npm run smoke:vsix                        # create and test a VSIX
npm run smoke:vsix -- /path/to/file.vsix   # test an existing VSIX
# Prefix with xvfb-run -a on headless Linux.
```

The script compiles tests, then `scripts/smoke-vsix.mjs` unpacks the VSIX in a
fresh temporary directory outside the repository. Without a supplied archive,
it invokes `vsce package`, whose prepublish hook builds the production bundle.
It requires `unzip` and launches VS Code at the engine floor (currently 1.125.0) with an empty temporary home, separate user data, and an empty `NODE_PATH`. Temporary files are removed on exit.

`src/smoke/bundle.smoke.ts` verifies discovery and activation of that unpacked
extension. With `APX_SMOKE=1`, activation exposes a test API for the bundled core
and org listing. The test asserts that an empty home has no authorizations, then
plans and applies org-less `generate-action` and compares written contents with
the preview. It exercises bundled dependencies without a real Salesforce org.

## CI and Marketplace jobs

`.github/workflows/ci.yml` runs Markdown lint and the VS Code engine-floor and
vsce parity tests, then prepares compiled tests and the development bundle
before testing minimum and stable VS Code. After the tests, `npm run package`
type-checks, lints and builds the production bundle once. vsce has no option to
skip the `vscode:prepublish` hook, so CI deletes that script from its checkout
(`npm pkg delete scripts.vscode:prepublish`) and then packages the VSIX, which
keeps vsce from building the bundle again. CI checks packaging inputs and the
resulting archive, smoke-tests the resulting VSIX and uploads it as an
artifact. CI also verifies that the publish toolchain in `.github/vsce`
installs and runs `npm run check:vsce-parity` to confirm its vsce version and
`@vscode/vsce` override pins (see [dependencies.md](dependencies.md)) match the root
`package-lock.json` and `package.json` (the same check is unit-tested by
`npm run test:vsce-parity` in `pretest`), so a vsce or override upgrade has to
update both. Dependabot watches both `/` and `/.github/vsce` with a `vsce`
group in each entry (excluding `@vscode/vsce` from the root minor/patch group),
so `@vscode/vsce` updates target both directories and the parity check keeps
both lockfiles and override pins in step.

`.github/workflows/marketplace.yml` runs when a GitHub Release is published or
when manually dispatched in publish mode with a tag:

- **build** checks out the tag with read-only repository permissions, verifies
  that it matches the package version, installs dependencies, runs both test
  hosts, builds the production VSIX, checks packaging inputs and the built VSIX
  archive, and smoke-tests the archive before uploading it.
- **publish** checks out only `.github/vsce` and
  `scripts/check-vsix-contents.mjs`, installs vsce from
  `.github/vsce/package-lock.json`, downloads that artifact, verifies the
  downloaded VSIX archive with `scripts/check-vsix-contents.mjs --vsix` before
  authenticating through the `marketplace` environment using Microsoft Entra ID,
  publishes the same VSIX and attaches it to the GitHub Release. It has
  repository write and OIDC permissions, and does not install the project's
  dependencies.
- **identity** is a separate manual mode that prints the managed identity's
  Marketplace member ID. It uses the same environment and OIDC authentication.

See [testing.md](testing.md) for extension-host tests and [README.md](README.md#release-process)
for the release overview.
