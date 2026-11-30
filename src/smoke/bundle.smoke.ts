import * as assert from 'assert';
import { mkdtemp, readFile, rm } from 'fs/promises';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import * as vscode from 'vscode';
import type { ApxCore } from '../core/load';

/** Executed by test-electron against only the unpacked shipping extension. */
export async function run(): Promise<void> {
	const extension = vscode.extensions.getExtension('syntax-syllogism.apx-ext');
	assert.ok(extension, 'Packaged extension was not discovered');
	assert.strictEqual(resolve(extension.extensionPath), resolve(process.env.APX_SMOKE_EXTENSION!));
	const api = await extension.activate() as { core: () => Promise<ApxCore>; listOrgs: () => Promise<unknown[]> };
	assert.ok(api, 'Smoke API was not enabled');
	assert.deepStrictEqual(await api.listOrgs(), [], 'Empty home must have no authorizations');
	const core = await api.core();
	const projectRoot = await mkdtemp(join(tmpdir(), 'apx-smoke-project-'));
	try {
		const useCase = core.useCases['generate-action'];
		const options = useCase.descriptor.optionsSchema.parse({
			className: 'SmokeAction', sobject: 'Account', outputPath: 'generated',
		});
		const ctx = { projectRoot, signal: new AbortController().signal, onProgress: () => undefined };
		const preview = await useCase.plan(undefined, options, ctx);
		assert.ok(preview.files.length > 0, 'Plan must include generated files');
		await useCase.apply(undefined, preview, { ...ctx, overwrite: 'overwrite' });
		for (const file of preview.files) {
			assert.strictEqual(await readFile(file.absolutePath, 'utf8'), file.content);
		}
	} finally { await rm(projectRoot, { recursive: true, force: true }); }
}
