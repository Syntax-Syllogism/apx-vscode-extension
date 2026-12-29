import * as vscode from 'vscode';
import { loadApxCore, retryableLoader } from './core/load';
import { login } from './core/login';
import { createOrgService } from './core/orgService';
import { runCommand } from './commands/runCommand';
export { findProjectRoots } from './commands/runCommand';
import { commandTable } from './registry/commandTable';
import { buildCommands } from './registry/commands';
import { createCommandRunner } from './runner/commandRunner';
import { ApxCommandsProvider } from './tree/apxCommandsProvider';
import { LastValueStore } from './util/memento';

export function activate(context: vscode.ExtensionContext): unknown {
	const output = vscode.window.createOutputChannel('Apx');
	const store = new LastValueStore(context.workspaceState);
	const orgs = createOrgService();
	const provider = new ApxCommandsProvider([]);
	// apx-core and @salesforce/core load lazily: the tree fills in once they resolve,
	// and no command pays for them until it is first run.
	const registry = retryableLoader(async () => {
		const commands = buildCommands(await loadApxCore());
		provider.refresh(commands);
		return commands;
	});
	const initialize = async (): Promise<void> => {
		try { await registry(); }
		catch (error) {
			output.appendLine(String(error));
			const action = await vscode.window.showErrorMessage('Unable to load Apx commands.', 'Retry', 'Show Output');
			if (action === 'Retry') { void initialize(); }
			if (action === 'Show Output') { output.show(true); }
		}
	};
	void initialize();
	const runner = createCommandRunner({
		output, orgs, core: loadApxCore,
		withProgress: vscode.window.withProgress,
		showInformationMessage: vscode.window.showInformationMessage,
		showWarningMessage: vscode.window.showWarningMessage,
		showErrorMessage: vscode.window.showErrorMessage,
		login: () => login(),
		dirtyDocuments: () => vscode.workspace.textDocuments.filter((document) => document.isDirty && document.uri.scheme === 'file').map((document) => document.uri.fsPath),
	});

	context.subscriptions.push(output, vscode.window.registerTreeDataProvider('apxCommands', provider));
	for (const [coreId, presentation] of Object.entries(commandTable)) {
		context.subscriptions.push(vscode.commands.registerCommand(presentation.id, () => runCommand({
			window: vscode.window, workspace: vscode.workspace, orgService: orgs,
			registry, runner, store, output,
		}, coreId)));
	}
	if (process.env.APX_SMOKE === '1') {
		return { core: loadApxCore, listOrgs: () => orgs.listOrgs() };
	}
}

export function deactivate(): void {}
