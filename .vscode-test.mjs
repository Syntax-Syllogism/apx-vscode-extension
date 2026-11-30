import { defineConfig } from '@vscode/test-cli';

// VS Code 1.125.0 runs Node 24.15.0, above bundled undici's >=22.19.0 floor.
export default defineConfig([
	{ label: 'min', version: '1.125.0', files: 'out/test/**/*.test.js' },
	{ label: 'stable', version: 'stable', files: 'out/test/**/*.test.js' },
]);
