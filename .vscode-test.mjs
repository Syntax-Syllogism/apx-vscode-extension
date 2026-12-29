import { defineConfig } from '@vscode/test-cli';
import { getVscodeEngineFloor } from './scripts/vscode-engine.mjs';

// Keep the minimum test host aligned with engines.vscode (1.125.0 runs Node 24.15.0, above bundled undici's >=22.19.0 floor).
export default defineConfig([
	{ label: 'min', version: getVscodeEngineFloor(), files: 'out/test/**/*.test.js' },
	{ label: 'stable', version: 'stable', files: 'out/test/**/*.test.js' },
]);
