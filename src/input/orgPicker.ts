import * as vscode from 'vscode';
import type { OrgChoice, OrgService } from '../core/orgService';

/** Returned by {@link pickOrg} when the user explicitly chooses to run without an org. */
export const NO_ORG = '';

interface OrgPickItem extends vscode.QuickPickItem {
	value: string;
}

export async function pickOrg(orgs: OrgService, lastValue: string | undefined, optional: boolean, projectRoot?: string, listing?: Promise<OrgChoice[]>, fallbackValue?: string): Promise<string | undefined> {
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
		const choices: OrgPickItem[] = prioritizeOrgChoices(await (listing ?? orgs.listOrgs(projectRoot)), lastValue, fallbackValue);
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

function matchesOrg(choice: OrgChoice, value: string | undefined): boolean {
	return value !== undefined && (choice.value === value || choice.username === value);
}

export function prioritizeOrgChoices(choices: readonly OrgChoice[], lastValue?: string, fallbackValue?: string): OrgChoice[] {
	const matchesLast = (choice: OrgChoice): boolean => matchesOrg(choice, lastValue);
	const matchesFallback = (choice: OrgChoice): boolean => matchesOrg(choice, fallbackValue);
	const preferred = choices.some(matchesLast)
		? matchesLast
		: choices.some(matchesFallback)
			? matchesFallback
			: (choice: OrgChoice): boolean => Boolean(choice.description?.split(', ').includes('default'));
	return [...choices].sort((left, right) => Number(preferred(right)) - Number(preferred(left)));
}
