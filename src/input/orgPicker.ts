import * as vscode from 'vscode';
import type { OrgChoice, OrgService } from '../core/orgService';

/** Returned by {@link pickOrg} when the user explicitly chooses to run without an org. */
export const NO_ORG = '';

interface OrgPickItem extends vscode.QuickPickItem {
	value: string;
}

export async function pickOrg(orgs: OrgService, lastValue: string | undefined, optional: boolean, projectRoot?: string, listing?: Promise<OrgChoice[]>): Promise<string | undefined> {
	const picker = vscode.window.createQuickPick<OrgPickItem>();
	picker.busy = true;
	picker.ignoreFocusOut = true;
	picker.matchOnDescription = true;
	picker.placeholder = 'Loading orgs…';
	const subscriptions: vscode.Disposable[] = [];
	const result = new Promise<string | undefined>((resolve) => {
		subscriptions.push(picker.onDidAccept(() => {
			if (!picker.busy && picker.selectedItems.length) { resolve(picker.selectedItems[0].value); }
		}), picker.onDidHide(() => resolve(undefined)));
	});
	picker.show();
	try {
		const choices: OrgPickItem[] = prioritizeOrgChoices(await (listing ?? orgs.listOrgs(projectRoot)), lastValue);
		if (optional) { choices.push({ label: '(none)', description: 'Run without a Salesforce org', value: NO_ORG }); }
		picker.items = choices;
		picker.busy = false;
		picker.placeholder = optional ? 'Select a Salesforce org (optional)' : 'Select a Salesforce org';
		return await result;
	} finally {
		for (const subscription of subscriptions) { subscription.dispose(); }
		picker.dispose();
	}
}

export function prioritizeOrgChoices(choices: readonly OrgChoice[], lastValue?: string): OrgChoice[] {
	const preferred = (choice: OrgChoice): boolean => lastValue ? choice.value === lastValue : Boolean(choice.description?.split(', ').includes('default'));
	return [...choices].sort((left, right) => Number(preferred(right)) - Number(preferred(left)));
}
