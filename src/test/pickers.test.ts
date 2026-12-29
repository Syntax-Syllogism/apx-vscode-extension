import * as assert from 'assert';
import { mkdtempSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import * as vscode from 'vscode';
import { loadApxCore } from '../core/load';
import type { OrgChoice, OrgService } from '../core/orgService';
import { pickFolder, REJECTED_FOLDER } from '../input/filePicker';
import { NO_ORG, pickOrg, prioritizeOrgChoices } from '../input/orgPicker';
import { pickOutputDirectory } from '../input/outputDirPicker';
import { buildCommands } from '../registry/commands';
import { ApxCommandsProvider } from '../tree/apxCommandsProvider';
import { withCreateQuickPick, withOpenDialog, withQuickPick, withWarningMessage, withWorkspaceFolders } from './helpers';

suite('Apx pickers and tree', () => {
	test('prioritizeOrgChoices moves the last-used org first without changing cancel semantics', () => {
		const choices = [
			{ label: 'one', value: 'one' },
			{ label: 'two', value: 'two' },
		];

		assert.deepStrictEqual(prioritizeOrgChoices(choices, 'two').map((choice) => choice.value), ['two', 'one']);
		assert.deepStrictEqual(prioritizeOrgChoices(choices).map((choice) => choice.value), ['one', 'two']);
	});

	test('pickOrg prioritizes an alias choice when the preferred value is its username', async () => {
		const picker = stubQuickPick<OrgPickItem>();
		await withCreateQuickPick(() => picker.picker, async () => {
			const pending = pickOrg(stubOrgService(), 'one', false, '/project', Promise.resolve([
				{ label: 'two', value: 'two', username: 'two' },
				{ label: 'dev (one)', value: 'dev', username: 'one' },
			]));
			await new Promise((resolve) => setImmediate(resolve));
			assert.strictEqual(picker.picker.busy, false);
			assert.deepStrictEqual(picker.picker.items.map((item) => item.value), ['dev', 'two']);
			picker.setSelected([picker.picker.items[0]]);
			picker.accept();
			assert.strictEqual(await pending, 'dev');
		});
	});

	test('pickOrg ignores accept while busy and returns the accepted choice once loaded', async () => {
		let resolveListing!: (choices: OrgChoice[]) => void;
		const listing = new Promise<OrgChoice[]>((resolve) => { resolveListing = resolve; });
		const picker = stubQuickPick<OrgPickItem>();
		const orgs = stubOrgService();
		await withCreateQuickPick(() => picker.picker, async () => {
			const pending = pickOrg(orgs, 'dev', false, '/project', listing);
			assert.strictEqual(picker.shown, true);
			assert.strictEqual(picker.picker.busy, true);
			assert.strictEqual(picker.picker.placeholder, 'Loading orgs…');
			let settled = false;
			void pending.then(() => { settled = true; });
			const choice = { label: 'dev (dev@example.com)', value: 'dev' };
			picker.setSelected([choice]);
			picker.accept();
			await Promise.resolve();
			assert.strictEqual(settled, false);
			resolveListing([choice]);
			await Promise.resolve();
			assert.strictEqual(picker.picker.busy, false);
			assert.strictEqual(picker.picker.placeholder, 'Select a Salesforce org');
			picker.accept();
			assert.strictEqual(await pending, 'dev');
			assert.strictEqual(picker.disposed, true);
		});
	});

	test('pickOrg resolves undefined and disposes when the picker is hidden', async () => {
		const picker = stubQuickPick<OrgPickItem>();
		await withCreateQuickPick(() => picker.picker, async () => {
			const pending = pickOrg(stubOrgService(), undefined, false, '/project', Promise.resolve([{ label: 'dev', value: 'dev' }]));
			picker.hide();
			assert.strictEqual(await pending, undefined);
			assert.strictEqual(picker.disposed, true);
		});
	});

	test('pickOrg offers "(none)" for optional orgs and returns NO_ORG when chosen', async () => {
		const picker = stubQuickPick<OrgPickItem>();
		await withCreateQuickPick(() => picker.picker, async () => {
			const pending = pickOrg(stubOrgService(), undefined, true, '/project', Promise.resolve([
				{ label: 'dev', value: 'dev', description: 'default' },
			]));
			await Promise.resolve();
			assert.strictEqual(picker.picker.busy, false);
			assert.strictEqual(picker.picker.placeholder, 'Select a Salesforce org (optional)');
			assert.deepStrictEqual(picker.picker.items.map((item) => item.label), ['dev', '(none)']);
			const none = picker.picker.items.find((item) => item.label === '(none)');
			assert.ok(none);
			assert.strictEqual(none.value, NO_ORG);
			assert.strictEqual(none.description, 'Run without a Salesforce org');
			picker.setSelected([none]);
			picker.accept();
			assert.strictEqual(await pending, NO_ORG);
			assert.strictEqual(picker.disposed, true);
		});
	});

	test('pickFolder returns project-relative paths and root as dot', async () => {
		await withWorkspaceFolders(['/repo'], async () => {
			await withOpenDialog([vscode.Uri.file('/repo/force-app')], async () => {
				assert.strictEqual(await pickFolder('Output folder'), 'force-app');
			});

			await withOpenDialog([vscode.Uri.file('/repo')], async () => {
				assert.strictEqual(await pickFolder('Output folder'), '.');
			});
		});
	});

	test('pickFolder rejects out-of-workspace folders', async () => {
		const warnings: string[] = [];
		await withWorkspaceFolders(['/repo'], async () => {
			await withOpenDialog([vscode.Uri.file('/outside')], async () => {
				await withWarningMessage(async (message) => {
					warnings.push(message);
					return undefined;
				}, async () => {
					assert.strictEqual(await pickFolder('Output folder'), REJECTED_FOLDER);
				});
			});
		});

		assert.deepStrictEqual(warnings, ['Choose a folder inside the current workspace.']);
	});

	test('pickFolder returns undefined when the dialog is cancelled', async () => {
		await withWorkspaceFolders(['/repo'], async () => {
			await withOpenDialog(undefined, async () => {
				assert.strictEqual(await pickFolder('Output folder'), undefined);
			});
		});
	});

	test('pickOutputDirectory shows Quick Pick with default as first item', async () => {
		const capturedItems: vscode.QuickPickItem[][] = [];

		await withWorkspaceFolders(['/repo'], async () => {
			await withQuickPick((items) => {
				capturedItems.push([...items]);
				return items[0];
			}, async () => {
				const result = await pickOutputDirectory({ label: 'Output folder', defaultValue: 'generated-files' });
				assert.strictEqual(result, 'generated-files');
			});
		});

		const items = capturedItems[0];
		assert.ok(items, 'showQuickPick should have been called');
		assert.strictEqual(items[0].label, 'generated-files');
		assert.strictEqual(items[0].description, 'Default');
	});

	test('pickOutputDirectory includes last-used as second item when different from default', async () => {
		const capturedItems: vscode.QuickPickItem[][] = [];

		await withWorkspaceFolders(['/repo'], async () => {
			await withQuickPick((items) => {
				capturedItems.push([...items]);
				return undefined;
			}, async () => {
				await pickOutputDirectory({
					label: 'Output folder',
					defaultValue: 'generated-files',
					lastValue: 'force-app',
				});
			});
		});

		const items = capturedItems[0];
		assert.strictEqual(items[0].label, 'generated-files');
		assert.strictEqual(items[0].description, 'Default');
		assert.strictEqual(items[1].label, 'force-app');
		assert.strictEqual(items[1].description, 'Last used');
	});

	test('pickOutputDirectory returns undefined when Quick Pick is cancelled', async () => {

		await withWorkspaceFolders(['/repo'], async () => {
			await withQuickPick(() => undefined, async () => {
				const result = await pickOutputDirectory({ label: 'Output folder', defaultValue: 'generated-files' });
				assert.strictEqual(result, undefined);
			});
		});
	});

	test('pickOutputDirectory falls back to folder picker for Choose Different Folder', async () => {

		await withWorkspaceFolders(['/repo'], async () => {
			await withQuickPick((items) => items.find((item) => item.label.includes('Choose Different Folder')), async () => {
				await withOpenDialog([vscode.Uri.file('/repo/custom-dir')], async () => {
					const result = await pickOutputDirectory({ label: 'Output folder', defaultValue: 'generated-files' });
					assert.strictEqual(result, 'custom-dir');
				});
			});
		});
	});

	test('pickOutputDirectory rejects out-of-workspace folders from custom fallback', async () => {
		const warnings: string[] = [];

		await withWorkspaceFolders(['/repo'], async () => {
			await withQuickPick((items) => items.find((item) => item.label.includes('Choose Different Folder')), async () => {
				await withOpenDialog([vscode.Uri.file('/outside')], async () => {
					await withWarningMessage(async (msg) => {
						warnings.push(msg);
						return undefined;
					}, async () => {
						const result = await pickOutputDirectory({ label: 'Output folder', defaultValue: 'generated-files' });
						assert.strictEqual(result, REJECTED_FOLDER);
					});
				});
			});
		});

		assert.deepStrictEqual(warnings, ['Choose a folder inside the current workspace.']);
	});

	test('pickOutputDirectory discovers sfdx-project.json package directories', async () => {
		const tempDir = mkdtempSync(join(tmpdir(), 'apx-test-'));
		writeFileSync(join(tempDir, 'sfdx-project.json'), JSON.stringify({
			packageDirectories: [
				{ path: 'force-app', default: true },
				{ path: 'packages/shared' },
			],
		}));
		const capturedItems: vscode.QuickPickItem[][] = [];

		await withWorkspaceFolders([tempDir], async () => {
			await withQuickPick((items) => {
				capturedItems.push([...items]);
				return undefined;
			}, async () => {
				await pickOutputDirectory({ label: 'Output folder', defaultValue: 'generated-files' });
			});
		});

		const labels = capturedItems[0].map((item) => item.label);
		assert.ok(labels.includes('force-app'), 'should include default package dir');
		assert.ok(labels.includes('packages/shared'), 'should include other package dirs');
	});

	test('pickOutputDirectory puts sfdx default package before non-default packages', async () => {
		const tempDir = mkdtempSync(join(tmpdir(), 'apx-test-'));
		writeFileSync(join(tempDir, 'sfdx-project.json'), JSON.stringify({
			packageDirectories: [
				{ path: 'packages/shared' },
				{ path: 'force-app', default: true },
			],
		}));
		const capturedItems: vscode.QuickPickItem[][] = [];

		await withWorkspaceFolders([tempDir], async () => {
			await withQuickPick((items) => {
				capturedItems.push([...items]);
				return undefined;
			}, async () => {
				await pickOutputDirectory({ label: 'Output folder', defaultValue: 'generated-files' });
			});
		});

		const packageItems = capturedItems[0].filter((item) => item.description === 'Package directory');
		assert.strictEqual(packageItems[0].label, 'force-app');
		assert.strictEqual(packageItems[1].label, 'packages/shared');
	});

	test('pickOutputDirectory ignores malformed sfdx-project.json without throwing', async () => {
		const tempDir = mkdtempSync(join(tmpdir(), 'apx-test-'));
		writeFileSync(join(tempDir, 'sfdx-project.json'), 'not valid json {{{');

		await withWorkspaceFolders([tempDir], async () => {
			await withQuickPick(() => undefined, async () => {
				const result = await pickOutputDirectory({ label: 'Output folder', defaultValue: 'generated-files' });
				assert.strictEqual(result, undefined);
			});
		});
	});

	test('pickOutputDirectory deduplicates candidates', async () => {
		const tempDir = mkdtempSync(join(tmpdir(), 'apx-test-'));
		writeFileSync(join(tempDir, 'sfdx-project.json'), JSON.stringify({
			packageDirectories: [{ path: 'generated-files', default: true }],
		}));
		const capturedItems: vscode.QuickPickItem[][] = [];

		await withWorkspaceFolders([tempDir], async () => {
			await withQuickPick((items) => {
				capturedItems.push([...items]);
				return undefined;
			}, async () => {
				await pickOutputDirectory({
					label: 'Output folder',
					defaultValue: 'generated-files',
					lastValue: 'generated-files',
				});
			});
		});

		const generatedFilesItems = capturedItems[0].filter((item) => item.label === 'generated-files');
		assert.strictEqual(generatedFilesItems.length, 1, 'generated-files should appear only once');
		assert.strictEqual(generatedFilesItems[0].description, 'Default');
	});

	test('tree provider groups AEP generation into subgroups and lists Dead Code under Analyze', async () => {
		const provider = new ApxCommandsProvider(buildCommands(await loadApxCore()));
		const groups = provider.getChildren();
		assert.deepStrictEqual(groups.map((node) => node.type === 'group' ? node.label : ''), ['AEP Generation', 'Analyze']);

		const subgroups = provider.getChildren(groups[0]);
		assert.deepStrictEqual(subgroups.map((node) => node.type === 'subgroup' ? node.label : ''), ['Pattern Layers', 'Selector Injection (AT4DX)', 'Domain Processes (AT4DX)']);
		const ids = (node: (typeof subgroups)[number]): string[] => provider.getChildren(node).map((child) => child.type === 'command' ? child.command.id : '');
		assert.deepStrictEqual(ids(subgroups[0]), ['apx.generate', 'apx.generate.selector', 'apx.generate.domain', 'apx.generate.service', 'apx.generate.unitofwork']);
		assert.deepStrictEqual(ids(subgroups[1]), ['apx.generate.selector.method', 'apx.generate.selector.field-injection']);
		assert.deepStrictEqual(ids(subgroups[2]), ['apx.generate.action', 'apx.generate.criteria']);
		assert.deepStrictEqual(ids(groups[1]), ['apx.dead']);
	});
});

interface OrgPickItem extends vscode.QuickPickItem {
	value: string;
}

function stubOrgService(): OrgService {
	return {
		listOrgs: async () => [],
		connect: async () => ({}) as never,
		resolveUsername: async (value) => value,
		invalidate: async () => undefined,
	};
}

function stubQuickPick<T extends vscode.QuickPickItem>() {
	const acceptListeners: (() => void)[] = [];
	const hideListeners: (() => void)[] = [];
	let shown = false;
	let disposed = false;
	const picker = {
		busy: false,
		ignoreFocusOut: false,
		matchOnDescription: false,
		placeholder: '',
		items: [] as T[],
		selectedItems: [] as T[],
		onDidAccept: (listener: () => void) => {
			acceptListeners.push(listener);
			return { dispose: () => { const index = acceptListeners.indexOf(listener); if (index >= 0) { acceptListeners.splice(index, 1); } } };
		},
		onDidHide: (listener: () => void) => {
			hideListeners.push(listener);
			return { dispose: () => { const index = hideListeners.indexOf(listener); if (index >= 0) { hideListeners.splice(index, 1); } } };
		},
		show: () => { shown = true; },
		dispose: () => { disposed = true; },
	} as unknown as vscode.QuickPick<T>;
	return {
		picker,
		get shown() { return shown; },
		get disposed() { return disposed; },
		setSelected(items: readonly T[]) { picker.selectedItems = [...items]; },
		accept() { for (const listener of [...acceptListeners]) { listener(); } },
		hide() { for (const listener of [...hideListeners]) { listener(); } },
	};
}
