# Packaging and Marketplace

## Bundle and package

`esbuild.js` bundles `src/extension.ts` and its dependencies into CommonJS
`dist/extension.js`. Only `vscode` is external, including when loading apx-core
and Salesforce core through dynamic imports. Production builds are minified
and omit source maps. Build warnings are visible.

```bash
npm run package         # type-check, lint, production bundle
npm run package:vsix    # production build and vsce package --no-dependencies
npm run check:vsix      # check the files selected by vsce for packaging
```

`.vscodeignore` excludes source, test output, developer docs and repository tooling.
`scripts/check-vsix-contents.mjs` checks `vsce ls --no-dependencies` against an
allowlist: `package.json`, `README.md`, `CHANGELOG.md`, `LICENSE`, `dist/**` and
`media/**`. The four root files and `dist/extension.js` must exist. This checks
current packaging inputs; it does not inspect an existing VSIX archive.

## Isolated VSIX smoke test

```bash
npm run smoke:vsix                        # create and test a VSIX
npm run smoke:vsix -- /path/to/file.vsix   # test an existing VSIX
# Prefix with xvfb-run -a on headless Linux.
```

The script compiles tests, then `scripts/smoke-vsix.mjs` unpacks the VSIX in a
fresh temporary directory outside the repository. Without a supplied archive,
it invokes `vsce package`, whose prepublish hook builds the production bundle.
It requires `unzip` and launches VS Code 1.125.0 with an empty temporary home,
separate user data, and an empty `NODE_PATH`. Temporary files are removed on exit.

`src/smoke/bundle.smoke.ts` verifies discovery and activation of that unpacked
extension. With `APX_SMOKE=1`, activation exposes a test API for the bundled core
and org listing. The test asserts that an empty home has no authorizations, then
plans and applies org-less `generate-action` and compares written contents with
the preview. It exercises bundled dependencies without a real Salesforce org.

## CI and Marketplace jobs

`.github/workflows/ci.yml` runs ESLint, Markdown lint and type checking, prepares
compiled tests and the bundle once, then tests minimum and stable VS Code.
It packages with `--no-scripts` to reuse that build, checks packaging inputs,
smoke-tests the resulting VSIX and uploads it as an artifact.

`.github/workflows/marketplace.yml` runs when a GitHub Release is published or
when manually dispatched in publish mode with a tag:

- **build** checks out the tag with read-only repository permissions, verifies
  that it matches the package version, installs dependencies, runs both test
  hosts, builds the production VSIX, checks packaging inputs and smoke-tests
  the archive before uploading it.
- **publish** downloads that artifact, authenticates through the `marketplace`
  environment using Microsoft Entra ID, publishes the same VSIX with a pinned
  vsce version and attaches it to the GitHub Release. It has repository write
  and OIDC permissions, without a checkout or project dependency install.
- **identity** is a separate manual mode that prints the managed identity's
  Marketplace member ID. It uses the same environment and OIDC authentication.

See [testing.md](testing.md) for extension-host tests and [README.md](README.md#release-process)
for the release overview.
