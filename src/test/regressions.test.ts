import * as assert from 'assert';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import * as vscode from 'vscode';
import { z } from 'zod';
import { ConfigAggregator, type OrgAuthorization } from '@salesforce/core';
import { runCommand, type RunCommandDeps } from '../commands/runCommand';
import { loadApxCore, retryableLoader, type SfCore } from '../core/load';
import { authorizationChoices, createOrgService } from '../core/orgService';
import { gatherInputs, type InputApi } from '../input/gatherInputs';
import { pickOutputDirectory } from '../input/outputDirPicker';
import { prioritizeOrgChoices } from '../input/orgPicker';
import { buildCommands } from '../registry/commands';
import type { CommandDef } from '../registry/types';
import { createCommandRunner, type RunnerDeps } from '../runner/commandRunner';
import { LastValueStore } from '../util/memento';
import { MemoryMemento, MemoryOutputChannel, withOpenDialog, withQuickPick, withWarningMessage, withWorkspaceFolders } from './helpers';

function store(): LastValueStore { return new LastValueStore(new MemoryMemento()); }
function inputApi(overrides: Partial<InputApi> = {}): InputApi {
	return {
		pickOrg: async () => 'dev', pickFile: async () => undefined,
		pickOutputDirectory: async () => 'generated', showInputBox: async () => 'good',
		showQuickPick: async (items) => items[0], showBooleanPick: async (items) => items,
		showWarningMessage: async () => undefined, showErrorMessage: async () => undefined,
		...overrides,
	};
}
function command(overrides: Partial<CommandDef> = {}): CommandDef {
	return { id: 'apx.test', coreId: 'test', cliId: 'test', title: 'Test', group: 'Test', kind: 'write',
		requiresOrg: 'none', destructive: false, inputs: [], optionsSchema: z.object({}), ...overrides };
}

async function withDefaultTargetOrg(getValue: (root: string | undefined) => string | undefined, task: () => Promise<void>): Promise<void> {
	const original = vscode.workspace.getConfiguration;
	(vscode.workspace as unknown as { getConfiguration: typeof original }).getConfiguration = ((section?: string, scope?: vscode.ConfigurationScope) => {
		if (section !== 'apx') { return original.call(vscode.workspace, section); }
		const root = scope && 'fsPath' in scope ? scope.fsPath : undefined;
		const value = getValue(root);
		return { get: (key: string) => key === 'defaultTargetOrg' ? value : undefined } as unknown as vscode.WorkspaceConfiguration;
	}) as typeof original;
	try {
		await task();
	} finally {
		(vscode.workspace as unknown as { getConfiguration: typeof original }).getConfiguration = original;
	}
}

suite('Tech debt regressions', () => {
	test('a failed module load is retried and subsequent loads are cached', async () => {
		let attempts = 0;
		const load = retryableLoader(async () => { if (++attempts === 1) { throw new Error('transient'); } return 'loaded'; });
		await assert.rejects(load(), /transient/);
		assert.strictEqual(await load(), 'loaded');
		assert.strictEqual(await load(), 'loaded');
		assert.strictEqual(attempts, 2);
	});

	test('listOrgs resolves project config with the real ConfigAggregator and global fallback', async () => {
		const root = await mkdtemp(join(tmpdir(), 'apx-org-test-'));
		const home = join(root, 'home');
		const previousHome = process.env.HOME;
		const previousProfile = process.env.USERPROFILE;
		try {
			const projects = [join(root, 'one'), join(root, 'two'), join(root, 'fallback')];
			for (const [index, project] of projects.slice(0, 2).entries()) {
				await mkdir(join(project, '.sf'), { recursive: true });
				await writeFile(join(project, '.sf/config.json'), JSON.stringify({ 'target-org': index ? 'second' : 'first' }));
			}
			await mkdir(join(home, '.sf'), { recursive: true });
			await writeFile(join(home, '.sf/config.json'), JSON.stringify({ 'target-org': 'global' }));
			await mkdir(projects[2], { recursive: true });
			process.env.HOME = home;
			process.env.USERPROFILE = home;
			await ConfigAggregator.clearInstance();
			const fake = {
				StateAggregator: {
					clearInstance: () => undefined,
					getInstance: async () => ({
						aliases: { resolveUsername: (value: string) => ({ first: 'one', second: 'two', global: 'three' })[value] ?? value },
					}),
				},
				AuthInfo: {
					listAllAuthorizations: async () => [
						{ username: 'one', aliases: ['first'] },
						{ username: 'two', aliases: ['second'] },
						{ username: 'three', aliases: ['global'] },
					],
				},
				ConfigAggregator,
			} as unknown as SfCore;
			const orgs = createOrgService(async () => fake);
			for (const [index, project] of projects.slice(0, 2).entries()) {
				const choices = await orgs.listOrgs(project);
				assert.strictEqual(prioritizeOrgChoices(choices)[0].value, index ? 'second' : 'first');
				assert.strictEqual(prioritizeOrgChoices(choices, 'first')[0].value, 'first');
				assert.strictEqual(choices.find((choice) => choice.value === (index ? 'second' : 'first'))?.description, 'default');
			}
			const fallback = await orgs.listOrgs(projects[2]);
			assert.strictEqual(prioritizeOrgChoices(fallback)[0].value, 'global');
			assert.strictEqual(fallback.find((choice) => choice.value === 'global')?.description, 'default');
		} finally {
			await ConfigAggregator.clearInstance();
			if (previousHome === undefined) { delete process.env.HOME; } else { process.env.HOME = previousHome; }
			if (previousProfile === undefined) { delete process.env.USERPROFILE; } else { process.env.USERPROFILE = previousProfile; }
			await rm(root, { recursive: true, force: true });
		}
	});

	test('authorization choices mark default and expired, omit errors and keep aliasless orgs', () => {
		const choices = authorizationChoices([
			{ username: 'one', aliases: ['dev'], isExpired: true },
			{ username: 'two', aliases: [] }, { username: 'broken', error: 'bad' },
		] as OrgAuthorization[], 'one');
		assert.deepStrictEqual(choices, [
			{ label: 'dev (one)', value: 'dev', username: 'one', description: 'default, expired' },
			{ label: 'two', value: 'two', username: 'two', description: undefined },
		]);
	});

	test('preferred org resolves a username against an aliased choice and uses the project default', async () => {
		const choices = authorizationChoices([
			{ username: 'one', aliases: ['dev'] },
			{ username: 'two', aliases: ['qa'] },
		] as OrgAuthorization[], 'one');
		assert.deepStrictEqual(prioritizeOrgChoices(choices, 'one').map((choice) => choice.value), ['dev', 'qa']);

		const cmd = command({ inputs: [{ key: 'org', kind: 'org', label: 'Org', required: true }] });
		const seen: (string | undefined)[] = [];
		let result: Awaited<ReturnType<typeof gatherInputs>>;
		await withDefaultTargetOrg(() => 'one', async () => {
			result = await gatherInputs(cmd, store(), inputApi({
				pickOrg: async (preferred) => { seen.push(preferred); return 'dev'; },
			}), '/project');
		});
		assert.deepStrictEqual(seen, ['one']);
		assert.strictEqual(result?.org, 'dev');
	});

	test('remembered org is scoped per project so another project default is not overridden', async () => {
		const cmd = command({ inputs: [{ key: 'org', kind: 'org', label: 'Org', required: true }] });
		const shared = store();
		const seen: (string | undefined)[] = [];
		const api = inputApi({
			pickOrg: async (preferred) => { seen.push(preferred); return preferred ?? 'first-org'; },
		});
		await withDefaultTargetOrg((root) => root === '/project-two' ? 'second-org' : undefined, async () => {
			const first = await gatherInputs(cmd, shared, api, '/project-one');
			const second = await gatherInputs(cmd, shared, api, '/project-two');
			assert.strictEqual(first?.org, 'first-org');
			assert.strictEqual(second?.org, 'second-org');
			assert.deepStrictEqual(seen, [undefined, 'second-org']);
			assert.strictEqual(shared.get('test', 'org', '/project-one'), 'first-org');
			assert.strictEqual(shared.get('test', 'org', '/project-two'), 'second-org');
		});
	});

	test('prioritizeOrgChoices falls back to the default when a remembered org is absent', () => {
		const choices = [
			{ label: 'one', value: 'one', username: 'one' },
			{ label: 'qa (two)', value: 'qa', username: 'two', description: 'default' },
		];
		assert.deepStrictEqual(prioritizeOrgChoices(choices, 'removed').map((choice) => choice.value), ['qa', 'one']);
		assert.deepStrictEqual(prioritizeOrgChoices(choices, 'removed', 'two').map((choice) => choice.value), ['qa', 'one']);
		assert.deepStrictEqual(prioritizeOrgChoices(choices, undefined, 'two').map((choice) => choice.value), ['qa', 'one']);
	});

	test('connections cache by username, refresh aliases, and invalidate on request', async () => {
		let alias = 'one';
		let snapshot = alias;
		const created: string[] = [];
		const fake = {
			StateAggregator: { clearInstance: () => { snapshot = alias; }, getInstance: async () => ({ aliases: { resolveUsername: () => snapshot } }) },
			AuthInfo: { create: async ({ username }: { username: string }) => username },
			Connection: { create: async ({ authInfo }: { authInfo: string }) => { created.push(authInfo); return { username: authInfo }; } },
		} as unknown as SfCore;
		const orgs = createOrgService(async () => fake);
		const first = await orgs.connect('dev');
		assert.strictEqual(await orgs.connect('dev'), first);
		alias = 'two';
		assert.notStrictEqual(await orgs.connect('dev'), first);
		await orgs.invalidate('dev');
		await orgs.connect('dev');
		assert.deepStrictEqual(created, ['one', 'two', 'two']);
	});

	test('boolean-dependent folders use the second selected workspace root', async () => {
		const cmd = command({ inputs: [
			{ key: 'enabled', kind: 'boolean', label: 'Enabled' },
			{ key: 'folder', kind: 'folder', label: 'Folder', required: true, dependsOn: 'enabled' },
		] });
		await withWorkspaceFolders(['/first', '/second'], async () => {
			const result = await gatherInputs(cmd, store(), inputApi({ pickOutputDirectory: async (options) => {
				assert.strictEqual(options.workspaceRoot, '/second'); return 'generated';
			} }), '/second');
			assert.strictEqual(result?.options.folder, 'generated');
		});
	});

	for (const required of [true, false]) {
		test(`a rejected ${required ? 'required' : 'optional'} output folder cancels gathering`, async () => {
			const cmd = command({ inputs: [
				{ key: 'folder', kind: 'folder', label: 'Folder', required },
				{ key: 'name', kind: 'string', label: 'Name', required: true },
			] });
			const values = store();
			let askedName = false;
			await withWorkspaceFolders(['/repo'], async () => {
				await withQuickPick((items) => items.find((item) => item.label.includes('Choose Different Folder')), async () => {
					await withOpenDialog([vscode.Uri.file('/outside')], async () => {
						await withWarningMessage(async () => undefined, async () => {
							const result = await gatherInputs(cmd, values, inputApi({
								pickOutputDirectory,
								showInputBox: async () => { askedName = true; return 'good'; },
							}), '/repo');
							assert.strictEqual(result, undefined);
						});
					});
				});
			});
			assert.strictEqual(askedName, false);
			assert.strictEqual(values.get(cmd.coreId, 'folder'), undefined);
		});
	}

	test('a cancelled folder dialog still skips an optional output folder', async () => {
		const cmd = command({ inputs: [{ key: 'folder', kind: 'folder', label: 'Folder' }] });
		await withWorkspaceFolders(['/repo'], async () => {
			await withQuickPick((items) => items.find((item) => item.label.includes('Choose Different Folder')), async () => {
				await withOpenDialog(undefined, async () => {
					const result = await gatherInputs(cmd, store(), inputApi({ pickOutputDirectory }), '/repo');
					assert.deepStrictEqual(result?.options, {});
				});
			});
		});
	});

	for (const valid of [true, false]) {
		test(`validation checks the fifth re-entry and ${valid ? 'accepts it' : 'reports exhaustion'}`, async () => {
			let prompts = 0;
			const errors: string[] = [];
			const cmd = command({ optionsSchema: z.object({ name: z.literal('good'), child: z.string() }), inputs: [
				{ key: 'name', label: 'Name', kind: 'string', required: true },
				{ key: 'child', label: 'Child', kind: 'string', dependsOn: 'name', required: true },
			] });
			const result = await gatherInputs(cmd, store(), inputApi({
				showInputBox: async (options) => options.prompt === 'Name' ? (++prompts === 6 && valid ? 'good' : 'bad') : 'child',
				showErrorMessage: async (message) => { errors.push(message); },
			}));
			assert.strictEqual(prompts, 6);
			if (valid) {
				assert.ok(result);
				assert.deepStrictEqual(result.display, ['Name: good', 'Child: child']);
				assert.deepStrictEqual(errors, []);
			} else {
				assert.strictEqual(result, undefined);
				assert.ok(errors[0].startsWith('Name: '));
			}
		});
	}

	test('command flow handles login, multi-root selection, load failures and missing definitions', async () => {
		const root = await mkdtemp(join(tmpdir(), 'apx-flow-'));
		try {
			const roots = [join(root, 'one'), join(root, 'two')];
			for (const project of roots) { await mkdir(project); await writeFile(join(project, 'sfdx-project.json'), '{}'); }
			const output = new MemoryOutputChannel();
			const errors: string[] = [];
			const terminalCommands: string[] = [];
			const listed: (string | undefined)[] = [];
			const runs: string[] = [];
			let choices = [] as { label: string; value: string }[];
			const deps: RunCommandDeps = {
				window: {
					showQuickPick: (async (items: { value: string }[]) => items[1]) as unknown as RunCommandDeps['window']['showQuickPick'],
					showWarningMessage: (async () => 'Log in to an org') as RunCommandDeps['window']['showWarningMessage'],
					showErrorMessage: (async (message: string) => { errors.push(message); }) as RunCommandDeps['window']['showErrorMessage'],
					createTerminal: (() => ({ show: () => undefined, sendText: (text: string) => terminalCommands.push(text) })) as unknown as RunCommandDeps['window']['createTerminal'],
					withProgress: (async (_options: unknown, action: () => unknown) => action()) as unknown as RunCommandDeps['window']['withProgress'],
				},
				workspace: { workspaceFolders: roots.map((project, index) => ({ uri: vscode.Uri.file(project), name: project, index })) },
				orgService: { listOrgs: async (project) => { listed.push(project); return choices; }, connect: async () => ({} as never), resolveUsername: async (v) => v, invalidate: async () => undefined },
				registry: async () => [command({ requiresOrg: 'required' })], store: store(), output,
				runner: { run: async (_cmd, _inputs, project) => { runs.push(project); } }, inputApi: inputApi(),
			};
			await runCommand(deps, 'test');
			assert.deepStrictEqual(terminalCommands, ['sf org login web']);
			choices = [{ label: 'dev', value: 'dev' }];
			await runCommand(deps, 'test');
			assert.deepStrictEqual(runs, [roots[1]]);
			assert.deepStrictEqual(listed, [roots[1], roots[1]]);
			await runCommand(deps, 'missing');
			assert.ok(output.value.includes('Missing Apx command definition: missing'));
			deps.registry = async () => { throw new Error('core failed'); };
			await runCommand(deps, 'test');
			assert.ok(output.value.includes('core failed'));
			assert.strictEqual(errors.length, 1);
		} finally { await rm(root, { recursive: true, force: true }); }
	});

	test('cancellation during apply aborts the core signal; auth failure includes a visible hint', async function () {
		// This integration test also pays for the first cold apx-core import.
		this.timeout(10000);
		const real = await loadApxCore();
		const cmd = buildCommands(real).find((c) => c.coreId === 'generate-action')!;
		for (const authError of [false, true]) {
			const source = new vscode.CancellationTokenSource();
			const errors: unknown[][] = [];
			let signal: AbortSignal | undefined;
			const core = { ...real, useCases: { ...real.useCases, 'generate-action': {
				...real.useCases['generate-action'],
				plan: async () => ({ baseDir: '/project', files: [{ status: 'new', relativePath: 'a.cls', absolutePath: '/project/a.cls', content: '', artifactId: 'actionClass' }] }),
				apply: async (_conn: unknown, _plan: unknown, ctx: { signal: AbortSignal }) => {
					if (authError) { throw Object.assign(new Error('expired'), { name: 'RefreshTokenAuthError' }); }
					signal = ctx.signal;
					const cancelled = new Promise<void>((resolve) => signal!.addEventListener('abort', () => resolve(), { once: true }));
					source.cancel();
					await cancelled;
					ctx.signal.throwIfAborted();
				},
			} } } as unknown as typeof real;
			const deps: RunnerDeps = {
				core: async () => core, orgs: createOrgService(), output: new MemoryOutputChannel(),
				withProgress: (async (_options: unknown, action: (p: unknown, t: vscode.CancellationToken) => unknown) => action({ report: () => undefined }, source.token)) as RunnerDeps['withProgress'],
				showInformationMessage: (async () => 'Apply') as RunnerDeps['showInformationMessage'],
				showWarningMessage: (async () => undefined) as RunnerDeps['showWarningMessage'],
				showErrorMessage: (async (...args: unknown[]) => { errors.push(args); }) as RunnerDeps['showErrorMessage'],
				setStatusBarMessage: () => undefined,
				login: () => undefined,
			};
			await createCommandRunner(deps).run(cmd, { options: { className: 'Test', sobject: 'Account' }, display: [] }, '/project');
			if (authError) {
				assert.ok(String(errors[0][0]).includes('Re-authenticate'));
				assert.deepStrictEqual(errors[0].slice(1), ['Show Output', 'Log In']);
			} else { assert.strictEqual(signal?.aborted, true); assert.deepStrictEqual(errors, []); }
			source.dispose();
		}
	});

	test('extension host Node satisfies the bundled undici runtime floor', async () => {
		const engines = JSON.parse(await readFile(join(__dirname, '../../node_modules/@jsforce/jsforce-node/node_modules/undici/package.json'), 'utf8')).engines;
		console.log(`Extension host Node ${process.versions.node}; undici requires ${engines.node}`);
		const [major, minor] = process.versions.node.split('.').map(Number);
		assert.ok(major > 22 || major === 22 && minor >= 19, process.versions.node);
	});
});
