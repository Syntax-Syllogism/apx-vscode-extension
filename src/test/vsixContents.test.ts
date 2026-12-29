import * as assert from 'assert';
import { execFileSync } from 'child_process';
import { copyFile, mkdir, mkdtemp, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join, resolve } from 'path';
import { pathToFileURL } from 'url';

interface CheckVsixModule {
	assertContents(files: string[], options?: { manifestText?: string; manifestSource?: string }): void;
	assertVsixContents(entries: string[], options?: { manifestText?: string }): void;
	extractReferencedIcons(rawManifest: string, sourceLabel?: string): string[];
	listVsixFiles(vsixPath: string): string[];
	parseArgs(argv: string[]): { mode: 'inputs' } | { mode: 'vsix'; vsixPath: string };
}

const repoRoot = resolve(__dirname, '..', '..');
const scriptPath = join(repoRoot, 'scripts', 'check-vsix-contents.mjs');
const nodeEnv = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };

const expectedInputs = [
	'package.json',
	'README.md',
	'CHANGELOG.md',
	'LICENSE',
	'dist/extension.js',
	'media/apx-logo.png',
	'media/apx.svg',
];

const expectedArchiveEntries = [
	'[Content_Types].xml',
	'extension.vsixmanifest',
	'extension/package.json',
	'extension/readme.md',
	'extension/changelog.md',
	'extension/LICENSE.txt',
	'extension/dist/extension.js',
	'extension/media/apx-logo.png',
	'extension/media/apx.svg',
];

function makeManifest(icon = 'media/apx-logo.png', viewIcon = 'media/apx.svg'): string {
	return JSON.stringify({
		icon,
		contributes: {
			viewsContainers: {
				activitybar: [{ id: 'apx', title: 'Apx', icon: viewIcon }],
			},
		},
	});
}

const crcTable = Array.from({ length: 256 }, (_, i) => {
	let c = i;
	for (let k = 0; k < 8; k++) {
		c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
	}
	return c >>> 0;
});

function crc32(data: Buffer): number {
	let crc = 0xffffffff;
	for (const byte of data) {
		crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function buildZip(
	entries: string[],
	contents: Record<string, string | Buffer> = {},
	localNames: Record<string, string> = {},
): Buffer {
	const locals: Buffer[] = [];
	const centrals: Buffer[] = [];
	let offset = 0;

	for (const name of entries) {
		const nameBuf = Buffer.from(name, 'utf8');
		const localNameBuf = Object.prototype.hasOwnProperty.call(localNames, name)
			? Buffer.from(localNames[name], 'utf8')
			: nameBuf;
		const raw = Object.prototype.hasOwnProperty.call(contents, name)
			? contents[name]
			: `content:${name}`;
		const data = Buffer.isBuffer(raw) ? raw : Buffer.from(raw, 'utf8');
		const crc = crc32(data);

		const local = Buffer.alloc(30);
		local.writeUInt32LE(0x04034b50, 0);
		local.writeUInt16LE(20, 4);
		local.writeUInt16LE(0, 6);
		local.writeUInt16LE(0, 8);
		local.writeUInt32LE(0, 10);
		local.writeUInt32LE(crc, 14);
		local.writeUInt32LE(data.length, 18);
		local.writeUInt32LE(data.length, 22);
		local.writeUInt16LE(localNameBuf.length, 26);
		local.writeUInt16LE(0, 28);
		locals.push(local, localNameBuf, data);

		const central = Buffer.alloc(46);
		central.writeUInt32LE(0x02014b50, 0);
		central.writeUInt16LE(20, 4);
		central.writeUInt16LE(20, 6);
		central.writeUInt16LE(0, 8);
		central.writeUInt16LE(0, 10);
		central.writeUInt32LE(0, 12);
		central.writeUInt32LE(crc, 16);
		central.writeUInt32LE(data.length, 20);
		central.writeUInt32LE(data.length, 24);
		central.writeUInt16LE(nameBuf.length, 28);
		central.writeUInt16LE(0, 30);
		central.writeUInt16LE(0, 32);
		central.writeUInt16LE(0, 34);
		central.writeUInt16LE(0, 36);
		central.writeUInt32LE(0, 38);
		central.writeUInt32LE(offset, 42);
		centrals.push(central, nameBuf);

		offset += local.length + localNameBuf.length + data.length;
	}

	const centralSize = centrals.reduce((sum, buf) => sum + buf.length, 0);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(0x06054b50, 0);
	end.writeUInt16LE(0, 4);
	end.writeUInt16LE(0, 6);
	end.writeUInt16LE(entries.length, 8);
	end.writeUInt16LE(entries.length, 10);
	end.writeUInt32LE(centralSize, 12);
	end.writeUInt32LE(offset, 16);
	end.writeUInt16LE(0, 20);

	return Buffer.concat([...locals, ...centrals, end]);
}

function loadChecker(): Promise<CheckVsixModule> {
	return import(pathToFileURL(scriptPath).href) as Promise<CheckVsixModule>;
}

suite('check-vsix-contents', () => {
	let checker: CheckVsixModule;
	let tempDir: string;

	suiteSetup(async () => {
		checker = await loadChecker();
		tempDir = await mkdtemp(join(tmpdir(), 'apx-check-vsix-test-'));
	});

	suiteTeardown(async () => {
		await rm(tempDir, { recursive: true, force: true });
	});

	test('importing the script does not execute the top-level check', () => {
		const stdout = execFileSync(
			process.execPath,
			['--input-type=module', '-e', `import { assertContents } from ${JSON.stringify(pathToFileURL(scriptPath).href)}; console.log(typeof assertContents);`],
			{ cwd: tempDir, encoding: 'utf8', env: nodeEnv },
		);
		assert.strictEqual(stdout.trim(), 'function');
	});

	test('assertContents accepts the allowed runtime file list', () => {
		assert.doesNotThrow(() => checker.assertContents(expectedInputs));
	});

	test('assertContents rejects unexpected files', () => {
		assert.throws(
			() => checker.assertContents([...expectedInputs, 'src/extension.ts']),
			/Unexpected VSIX files/,
		);
	});

	test('assertContents rejects missing required files', () => {
		assert.throws(
			() => checker.assertContents(expectedInputs.filter((file) => file !== 'media/apx.svg')),
			/Missing VSIX file: media\/apx\.svg/,
		);
	});

	test('assertContents rejects duplicate files and unsafe path segments', () => {
		assert.throws(
			() => checker.assertContents([...expectedInputs, 'dist/extension.js']),
			/Duplicate VSIX files/,
		);
		for (const badPath of [
			'media/../evil.png',
			'media/./apx.svg',
			'./media/apx.svg',
			'media/apx.svg/.',
			'media//apx.svg',
			'/media/apx.svg',
			'media/apx.svg/',
			'media\\apx.svg',
			'media/apx\0.svg',
		]) {
			assert.throws(
				() => checker.assertContents([...expectedInputs, badPath]),
				/Unsafe VSIX files/,
				`expected rejection for ${JSON.stringify(badPath)}`,
			);
		}
	});

	test('assertVsixContents rejects unsafe path segments in archive entries', () => {
		const manifestText = makeManifest();
		for (const badEntry of [
			'extension/media/./apx.svg',
			'extension/media/../evil.png',
			'./extension/media/apx.svg',
			'extension/media/apx.svg/.',
			'extension/media//apx.svg',
			'/extension/media/apx.svg',
			'extension/media/apx.svg/',
			'extension/media\\apx.svg',
			'extension/media/apx\0.svg',
		]) {
			assert.throws(
				() => checker.assertVsixContents([...expectedArchiveEntries, badEntry], { manifestText }),
				/Unsafe VSIX archive entries/,
				`expected rejection for ${JSON.stringify(badEntry)}`,
			);
		}
	});

	test('assertVsixContents rejects an empty entry list', () => {
		assert.throws(
			() => checker.assertVsixContents([]),
			/VSIX archive entries list is empty/,
		);
	});

	test('assertVsixContents requires archived manifestText', () => {
		assert.throws(
			() => checker.assertVsixContents(expectedArchiveEntries),
			/Archived extension\/package\.json contents are required/,
		);
	});

	test('extractReferencedIcons validates manifest shape and icon paths', () => {
		assert.deepStrictEqual(
			checker.extractReferencedIcons(makeManifest('./media/a.png', './media/b.svg')),
			['media/a.png', 'media/b.svg'],
		);
		assert.throws(() => checker.extractReferencedIcons('{bad'), /Invalid JSON/);
		assert.throws(() => checker.extractReferencedIcons('[]'), /Invalid manifest object/);
		assert.throws(() => checker.extractReferencedIcons('{}'), /Missing or invalid "icon"/);
		assert.throws(() => checker.extractReferencedIcons(makeManifest('../evil.png')), /Unsafe or disallowed icon path/);
		assert.throws(() => checker.extractReferencedIcons(makeManifest('././media/apx.svg')), /Unsafe or disallowed icon path/);
		assert.throws(() => checker.extractReferencedIcons(makeManifest('media/./apx.svg')), /Unsafe or disallowed icon path/);
		assert.throws(() => checker.extractReferencedIcons(makeManifest('media//apx.svg')), /Unsafe or disallowed icon path/);
		assert.throws(() => checker.extractReferencedIcons(makeManifest('/media/apx.svg')), /Unsafe or disallowed icon path/);
		assert.throws(() => checker.extractReferencedIcons(makeManifest('media/apx.svg/')), /Unsafe or disallowed icon path/);
		assert.throws(() => checker.extractReferencedIcons(makeManifest('media/apx.svg/.')), /Unsafe or disallowed icon path/);
		assert.throws(() => checker.extractReferencedIcons(makeManifest('media\\apx.svg')), /Unsafe or disallowed icon path/);
		assert.throws(() => checker.extractReferencedIcons(makeManifest('media/apx\0.svg')), /Unsafe or disallowed icon path/);
		assert.throws(() => checker.extractReferencedIcons(makeManifest('dist/extension.js')), /Unsafe or disallowed icon path/);
		assert.throws(() => checker.extractReferencedIcons(JSON.stringify({ icon: 'media/a.png', contributes: { viewsContainers: { activitybar: [{ id: 'apx' }] } } })), /Missing or invalid view container icon/);
	});

	test('parseArgs accepts inputs, --vsix, --vsix= and positional forms and rejects invalid args', () => {
		assert.deepStrictEqual(checker.parseArgs([]), { mode: 'inputs' });
		assert.deepStrictEqual(checker.parseArgs(['--vsix', 'a.vsix']), { mode: 'vsix', vsixPath: 'a.vsix' });
		assert.deepStrictEqual(checker.parseArgs(['--vsix=a.vsix']), { mode: 'vsix', vsixPath: 'a.vsix' });
		assert.deepStrictEqual(checker.parseArgs(['a.vsix']), { mode: 'vsix', vsixPath: 'a.vsix' });
		assert.throws(() => checker.parseArgs(['--vsix']), /Usage:/);
		assert.throws(() => checker.parseArgs(['--vsix=']), /Usage:/);
		assert.throws(() => checker.parseArgs(['--unknown', 'a.vsix']), /Unexpected arguments/);
	});

	test('--vsix CLI passes on a valid archive without a checkout package.json', async () => {
		const isolatedDir = await mkdtemp(join(tmpdir(), 'apx-check-vsix-isolated-'));
		try {
			await mkdir(join(isolatedDir, 'scripts'));
			const isolatedScript = join(isolatedDir, 'scripts', 'check-vsix-contents.mjs');
			await copyFile(scriptPath, isolatedScript);
			const archive = join(isolatedDir, 'valid.vsix');
			await writeFile(archive, buildZip(expectedArchiveEntries, { 'extension/package.json': makeManifest() }));
			const stdout = execFileSync(process.execPath, [isolatedScript, '--vsix', archive], { cwd: isolatedDir, encoding: 'utf8', env: nodeEnv });
			assert.match(stdout, /Verified 9 VSIX archive entries/);
		} finally {
			await rm(isolatedDir, { recursive: true, force: true });
		}
	});

	test('--vsix CLI uses icons from the archived manifest when they differ from checkout', async () => {
		const entries = [
			'[Content_Types].xml',
			'extension.vsixmanifest',
			'extension/package.json',
			'extension/readme.md',
			'extension/changelog.md',
			'extension/LICENSE.txt',
			'extension/dist/extension.js',
			'extension/media/legacy-logo.png',
			'extension/media/legacy.svg',
		];
		const archive = join(tempDir, 'legacy-icons.vsix');
		await writeFile(archive, buildZip(entries, {
			'extension/package.json': makeManifest('media/legacy-logo.png', 'media/legacy.svg'),
		}));
		const stdout = execFileSync(process.execPath, [scriptPath, '--vsix', archive], { cwd: tempDir, encoding: 'utf8', env: nodeEnv });
		assert.match(stdout, /Verified 9 VSIX archive entries/);
	});

	test('--vsix CLI fails when archived manifest icon is missing even if checkout icons are present', async () => {
		const archive = join(tempDir, 'wrong-icons.vsix');
		await writeFile(archive, buildZip(expectedArchiveEntries, {
			'extension/package.json': makeManifest('media/legacy-logo.png', 'media/legacy.svg'),
		}));
		assert.throws(
			() => execFileSync(process.execPath, [scriptPath, '--vsix', archive], { encoding: 'utf8', stdio: 'pipe', env: nodeEnv }),
			/Missing VSIX file: extension\/media\/legacy-logo\.png/,
		);
	});

	test('--vsix CLI fails on invalid JSON or invalid icon path in archived extension/package.json', async () => {
		const badJson = join(tempDir, 'bad-json.vsix');
		await writeFile(badJson, buildZip(expectedArchiveEntries, { 'extension/package.json': '{not json' }));
		assert.throws(
			() => execFileSync(process.execPath, [scriptPath, '--vsix', badJson], { encoding: 'utf8', stdio: 'pipe', env: nodeEnv }),
			/Invalid JSON in extension\/package\.json/,
		);

		const badIcon = join(tempDir, 'bad-icon.vsix');
		await writeFile(badIcon, buildZip(expectedArchiveEntries, { 'extension/package.json': makeManifest('media/../evil.png') }));
		assert.throws(
			() => execFileSync(process.execPath, [scriptPath, '--vsix', badIcon], { encoding: 'utf8', stdio: 'pipe', env: nodeEnv }),
			/Unsafe or disallowed icon path in extension\/package\.json/,
		);
	});

	test('positional CLI argument also inspects the archive', async () => {
		const archive = join(tempDir, 'positional.vsix');
		await writeFile(archive, buildZip(expectedArchiveEntries, { 'extension/package.json': makeManifest() }));
		const stdout = execFileSync(process.execPath, [scriptPath, archive], { cwd: tempDir, encoding: 'utf8', env: nodeEnv });
		assert.match(stdout, /Verified 9 VSIX archive entries/);
	});

	test('--vsix CLI fails on an unexpected file in the archive', async () => {
		const archive = join(tempDir, 'unexpected.vsix');
		await writeFile(archive, buildZip([...expectedArchiveEntries, 'extension/extra.js'], { 'extension/package.json': makeManifest() }));
		assert.throws(
			() => execFileSync(process.execPath, [scriptPath, '--vsix', archive], { encoding: 'utf8', stdio: 'pipe', env: nodeEnv }),
			/Unexpected VSIX archive entries[\s\S]*extension\/extra\.js/,
		);
	});

	test('--vsix CLI fails on a missing required file in the archive', async () => {
		const archive = join(tempDir, 'missing-entry.vsix');
		await writeFile(archive, buildZip(expectedArchiveEntries.filter((entry) => entry !== 'extension/LICENSE.txt'), { 'extension/package.json': makeManifest() }));
		assert.throws(
			() => execFileSync(process.execPath, [scriptPath, '--vsix', archive], { encoding: 'utf8', stdio: 'pipe', env: nodeEnv }),
			/Missing VSIX file: extension\/LICENSE\.txt/,
		);
	});

	test('--vsix CLI fails on a duplicate entry in the archive', async () => {
		const archive = join(tempDir, 'duplicate.vsix');
		await writeFile(archive, buildZip([...expectedArchiveEntries, 'extension/dist/extension.js'], { 'extension/package.json': makeManifest() }));
		assert.throws(
			() => execFileSync(process.execPath, [scriptPath, '--vsix', archive], { encoding: 'utf8', stdio: 'pipe', env: nodeEnv }),
			/Duplicate VSIX archive entries/,
		);
	});

	test('--vsix CLI fails on dot-segment collision and empty-segment archive entries', async () => {
		const collision = join(tempDir, 'dot-collision.vsix');
		await writeFile(collision, buildZip([...expectedArchiveEntries, 'extension/media/./apx.svg'], { 'extension/package.json': makeManifest() }));
		assert.throws(
			() => execFileSync(process.execPath, [scriptPath, '--vsix', collision], { encoding: 'utf8', stdio: 'pipe', env: nodeEnv }),
			/Unsafe VSIX archive entries[\s\S]*extension\/media\/\.\/apx\.svg/,
		);

		const emptySegment = join(tempDir, 'empty-segment.vsix');
		await writeFile(emptySegment, buildZip([...expectedArchiveEntries, 'extension/media//apx.svg'], { 'extension/package.json': makeManifest() }));
		assert.throws(
			() => execFileSync(process.execPath, [scriptPath, '--vsix', emptySegment], { encoding: 'utf8', stdio: 'pipe', env: nodeEnv }),
			/Unsafe VSIX archive entries[\s\S]*extension\/media\/\/apx\.svg/,
		);
	});

	test('--vsix CLI fails on embedded NUL in a required entry name', async () => {
		const nulEntries = expectedArchiveEntries.map((entry) => (
			entry === 'extension/dist/extension.js' ? 'extension/dist/extension.js\0.evil' : entry
		));
		const archive = join(tempDir, 'embedded-nul.vsix');
		await writeFile(archive, buildZip(nulEntries, { 'extension/package.json': makeManifest() }));
		assert.throws(
			() => execFileSync(process.execPath, [scriptPath, '--vsix', archive], { encoding: 'utf8', stdio: 'pipe', env: nodeEnv }),
			/embedded NUL byte in ZIP entry name/,
		);
	});

	test('--vsix CLI fails on local file header and central directory name mismatch', async () => {
		const archive = join(tempDir, 'lfh-cd-mismatch.vsix');
		await writeFile(archive, buildZip(
			expectedArchiveEntries,
			{ 'extension/package.json': makeManifest() },
			{ 'extension/dist/extension.js': 'extension/dist/evil.js' },
		));
		assert.throws(
			() => execFileSync(process.execPath, [scriptPath, '--vsix', archive], { encoding: 'utf8', stdio: 'pipe', env: nodeEnv }),
			/local file header name mismatch/,
		);
	});

	test('--vsix CLI fails on matching UTF-8 BOM-prefixed ZIP entry headers', async () => {
		const bomEntry = '\uFEFFextension/dist/extension.js';
		const bomEntries = expectedArchiveEntries.map((entry) => (
			entry === 'extension/dist/extension.js' ? bomEntry : entry
		));
		const archive = join(tempDir, 'bom-prefixed.vsix');
		await writeFile(archive, buildZip(bomEntries, { 'extension/package.json': makeManifest() }));
		assert.deepStrictEqual(checker.listVsixFiles(archive), bomEntries);
		assert.throws(
			() => execFileSync(process.execPath, [scriptPath, '--vsix', archive], { encoding: 'utf8', stdio: 'pipe', env: nodeEnv }),
			/Unexpected VSIX archive entries[\s\S]*\uFEFFextension\/dist\/extension\.js/,
		);
	});

	test('--vsix CLI fails on truncated and trailing-byte ZIP archives', async () => {
		const validZip = buildZip(expectedArchiveEntries, { 'extension/package.json': makeManifest() });

		const trailing = join(tempDir, 'trailing-bytes.vsix');
		await writeFile(trailing, Buffer.concat([validZip, Buffer.from('extra')]));
		assert.throws(
			() => execFileSync(process.execPath, [scriptPath, '--vsix', trailing], { encoding: 'utf8', stdio: 'pipe', env: nodeEnv }),
			/end of central directory record not found/,
		);

		const truncated = join(tempDir, 'truncated.vsix');
		await writeFile(truncated, validZip.subarray(0, validZip.length - 10));
		assert.throws(
			() => execFileSync(process.execPath, [scriptPath, '--vsix', truncated], { encoding: 'utf8', stdio: 'pipe', env: nodeEnv }),
			/end of central directory record not found/,
		);

		const badCd = join(tempDir, 'bad-cd-bounds.vsix');
		const cdCorrupt = Buffer.from(validZip);
		const eocdOffset = cdCorrupt.length - 22;
		cdCorrupt.writeUInt32LE(cdCorrupt.readUInt32LE(eocdOffset + 12) - 1, eocdOffset + 12);
		await writeFile(badCd, cdCorrupt);
		assert.throws(
			() => execFileSync(process.execPath, [scriptPath, '--vsix', badCd], { encoding: 'utf8', stdio: 'pipe', env: nodeEnv }),
			/central directory bounds do not match archive/,
		);
	});

	test('--vsix CLI fails on a missing archive path', () => {
		const archive = join(tempDir, 'does-not-exist.vsix');
		assert.throws(
			() => execFileSync(process.execPath, [scriptPath, '--vsix', archive], { encoding: 'utf8', stdio: 'pipe', env: nodeEnv }),
			/VSIX archive not found/,
		);
	});

	test('--vsix CLI fails on an empty archive', async () => {
		const archive = join(tempDir, 'empty.vsix');
		await writeFile(archive, buildZip([]));
		assert.throws(
			() => execFileSync(process.execPath, [scriptPath, '--vsix', archive], { encoding: 'utf8', stdio: 'pipe', env: nodeEnv }),
			/Failed to read VSIX archive/,
		);
	});

	test('--vsix CLI fails on a corrupt archive', async () => {
		const archive = join(tempDir, 'corrupt.vsix');
		await writeFile(archive, 'not a zip archive');
		assert.throws(
			() => execFileSync(process.execPath, [scriptPath, '--vsix', archive], { encoding: 'utf8', stdio: 'pipe', env: nodeEnv }),
			/Failed to read VSIX archive/,
		);
	});

	test('--vsix CLI fails on a valid entry list with a corrupted payload byte (bad CRC)', async () => {
		const archive = join(tempDir, 'bad-crc.vsix');
		const zip = Buffer.from(buildZip(expectedArchiveEntries, { 'extension/package.json': makeManifest() }));
		const payloadMarker = Buffer.from('content:extension/dist/extension.js', 'utf8');
		const payloadOffset = zip.indexOf(payloadMarker);
		assert.notStrictEqual(payloadOffset, -1);
		zip[payloadOffset] ^= 0xff;
		await writeFile(archive, zip);
		// Central directory remains intact and lists the exact expected entries.
		assert.deepStrictEqual(checker.listVsixFiles(archive), expectedArchiveEntries);
		assert.throws(
			() => execFileSync(process.execPath, [scriptPath, '--vsix', archive], { encoding: 'utf8', stdio: 'pipe', env: nodeEnv }),
			/VSIX archive integrity check failed[\s\S]*bad CRC/,
		);
	});
});
