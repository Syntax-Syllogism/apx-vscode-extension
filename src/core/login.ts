import * as vscode from 'vscode';

export function login(window: Pick<typeof vscode.window, 'createTerminal'> = vscode.window): void {
	const terminal = window.createTerminal('Salesforce login');
	terminal.show();
	terminal.sendText('sf org login web');
}
