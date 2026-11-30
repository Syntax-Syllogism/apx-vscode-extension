import * as fs from 'fs/promises';
import * as path from 'path';
import * as vscode from 'vscode';
import type { OrgService } from '../core/orgService';
import { createVsCodeInputApi, gatherInputs, type InputApi } from '../input/gatherInputs';
import type { CommandDef } from '../registry/types';
import type { CommandRunner } from '../runner/commandRunner';
import type { LastValueStore } from '../util/memento';

export interface RunCommandDeps {
	window: Pick<typeof vscode.window, 'showErrorMessage' | 'showWarningMessage' | 'createTerminal' | 'showQuickPick' | 'withProgress'>;
	workspace: Pick<typeof vscode.workspace, 'workspaceFolders'>;
	orgService: OrgService;
	registry: () => Promise<readonly CommandDef[]>;
	runner: CommandRunner;
	store: LastValueStore;
	output: vscode.OutputChannel;
	inputApi?: InputApi;
}

export function login(window: Pick<typeof vscode.window, 'createTerminal'> = vscode.window): void {
	const terminal = window.createTerminal('Salesforce login');
	terminal.show();
	terminal.sendText('sf org login web');
}

export async function runCommand(deps: RunCommandDeps, commandId: string): Promise<void> {
	try {
		const command = (await deps.registry()).find((candidate) => candidate.coreId === commandId);
		if (!command) { deps.output.appendLine(`Missing Apx command definition: ${commandId}`); return; }
		const roots = await findProjectRoots((deps.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath));
		if (!roots.length) {
			await deps.window.showErrorMessage('Open a Salesforce DX project (a folder with sfdx-project.json) to use Apx.');
			return;
		}
		const projectRoot = roots.length === 1 ? roots[0] : (await deps.window.showQuickPick(
			roots.map((root) => ({ label: path.basename(root), description: root, value: root })),
			{ placeHolder: 'Select the Salesforce DX project', matchOnDescription: true },
		))?.value;
		if (!projectRoot) { return; }
		const choices = command.requiresOrg === 'none' ? [] : await deps.window.withProgress(
			{ location: vscode.ProgressLocation.Notification, title: 'Loading Salesforce orgs…' },
			() => deps.orgService.listOrgs(projectRoot),
		);
		if (command.requiresOrg === 'required' && !choices.length) {
			const action = await deps.window.showWarningMessage('No authenticated Salesforce orgs found.', 'Log in to an org');
			if (action === 'Log in to an org') { login(deps.window); }
			return;
		}
		const api = deps.inputApi ?? createVsCodeInputApi(deps.orgService, Promise.resolve(choices));
		const inputs = await gatherInputs(command, deps.store, api, projectRoot);
		if (inputs) { await deps.runner.run(command, inputs, projectRoot); }
	} catch (error) {
		deps.output.appendLine(error instanceof Error ? error.stack ?? error.message : String(error));
		const action = await deps.window.showErrorMessage('Unable to run the Apx command. See the Apx output channel.', 'Show Output');
		if (action === 'Show Output') { deps.output.show(true); }
	}
}

export async function findProjectRoots(folders: readonly string[]): Promise<string[]> {
	const found = await Promise.all(folders.map(async (folder) => {
		try {
			await fs.access(path.join(folder, 'sfdx-project.json'));
			return folder;
		} catch {
			return undefined;
		}
	}));
	return found.filter((folder): folder is string => Boolean(folder));
}
