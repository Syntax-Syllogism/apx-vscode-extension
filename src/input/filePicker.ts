import * as path from 'path';
import * as vscode from 'vscode';

/** The user chose a folder outside the workspace. Distinct from `undefined`, which means the dialog was cancelled. */
export const REJECTED_FOLDER = Symbol('rejectedFolder');

/** A project-relative folder, {@link REJECTED_FOLDER}, or undefined on cancel. */
export type FolderPick = string | typeof REJECTED_FOLDER | undefined;

export async function pickFile(label: string, defaultDirectory?: string): Promise<string | undefined> {
	const defaultUri = defaultDirectoryUri(defaultDirectory);
	const result = await vscode.window.showOpenDialog({
		canSelectFiles: true,
		canSelectFolders: false,
		canSelectMany: false,
		defaultUri,
		openLabel: label,
	});

	return result?.[0]?.fsPath;
}

export async function pickFolder(label: string, defaultDirectory?: string, root?: string): Promise<FolderPick> {
	const result = await vscode.window.showOpenDialog({
		canSelectFiles: false,
		canSelectFolders: true,
		canSelectMany: false,
		defaultUri: defaultDirectoryUri(defaultDirectory, root),
		openLabel: label,
	});
	const selected = result?.[0]?.fsPath;
	if (!selected) {
		return undefined;
	}

	const workspaceRoot = root ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
	if (!workspaceRoot) {
		return selected;
	}

	const relative = path.relative(workspaceRoot, selected);
	if (!relative) {
		return '.';
	}
	if (relative.startsWith('..') || path.isAbsolute(relative)) {
		await vscode.window.showWarningMessage('Choose a folder inside the current workspace.');
		return REJECTED_FOLDER;
	}

	return relative;
}

function defaultDirectoryUri(defaultDirectory?: string, root?: string): vscode.Uri | undefined {
	const workspaceRoot = root ?? vscode.workspace.workspaceFolders?.[0]?.uri.fsPath;
	if (!defaultDirectory) {
		return workspaceRoot ? vscode.Uri.file(workspaceRoot) : undefined;
	}

	return vscode.Uri.file(path.isAbsolute(defaultDirectory) || !workspaceRoot ? defaultDirectory : path.join(workspaceRoot, defaultDirectory));
}
