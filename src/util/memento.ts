import type * as vscode from 'vscode';

export class LastValueStore {
	public constructor(private readonly memento: vscode.Memento) {}

	public get(descriptorId: string, optionKey: string, scope?: string): string | undefined {
		return this.memento.get<string>(this.key(descriptorId, optionKey, scope));
	}

	public async set(descriptorId: string, optionKey: string, value: string | undefined, scope?: string): Promise<void> {
		if (!value) {
			return;
		}

		await this.memento.update(this.key(descriptorId, optionKey, scope), value);
	}

	private key(descriptorId: string, optionKey: string, scope?: string): string {
		return scope ? `apx.last.${descriptorId}.${optionKey}.${scope}` : `apx.last.${descriptorId}.${optionKey}`;
	}
}
