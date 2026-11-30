import type * as CoreModule from '@syntax-syllogism/apx-core' with { 'resolution-mode': 'import' };
export type ApxCore = typeof CoreModule;
export type SfCore = typeof import('@salesforce/core');

/** Cache successful loads, but allow a transient failure to be retried. */
export function retryableLoader<T>(load: () => Promise<T>): () => Promise<T> {
	let cached: Promise<T> | undefined;
	return () => cached ??= Promise.resolve().then(load).catch((error: unknown) => {
		cached = undefined;
		throw error;
	});
}
const coreLoader = retryableLoader(() => import('@syntax-syllogism/apx-core'));
const sfLoader = retryableLoader(() => import('@salesforce/core'));

function disableSalesforceLogs(): void {
	process.env.SF_DISABLE_LOG_FILE ??= 'true';
	process.env.SFDX_DISABLE_LOG_FILE ??= 'true';
}

export function loadApxCore(): Promise<ApxCore> {
	disableSalesforceLogs();
	return coreLoader();
}

export function loadSfCore(): Promise<SfCore> {
	disableSalesforceLogs();
	return sfLoader();
}
