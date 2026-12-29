import { execFileSync } from 'node:child_process';
import { closeSync, fstatSync, openSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const ALLOWED_INPUTS = /^(?:package\.json|README\.md|CHANGELOG\.md|LICENSE|dist\/extension\.js|media\/.+\.(?:png|svg))$/;
const ALLOWED_VSIX_ENTRIES = /^(?:\[Content_Types\]\.xml|extension\.vsixmanifest|extension\/(?:package\.json|readme\.md|changelog\.md|LICENSE\.txt|dist\/extension\.js|media\/.+\.(?:png|svg)))$/;
const ALLOWED_ICON_PATH = /^media\/.+\.(?:png|svg)$/;
const ARCHIVE_MANIFEST_ENTRY = 'extension/package.json';
const MAX_MANIFEST_BYTES = 1024 * 1024;
const MAX_VSIX_BYTES = 64 * 1024 * 1024;
const ZIP_EOCD_SIGNATURE = 0x06054b50;
const ZIP_CD_SIGNATURE = 0x02014b50;
const ZIP_LFH_SIGNATURE = 0x04034b50;
const ZIP_EOCD_MIN_SIZE = 22;
const ZIP_CD_MIN_SIZE = 46;
const ZIP_LFH_MIN_SIZE = 30;
const ZIP_MAX_COMMENT_BYTES = 0xffff;
const utf8Decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

function hasUnsafePathSegments(file) {
  if (!file || file.includes('\\') || file.includes('\0')) {
    return true;
  }
  return file.split('/').some((segment) => segment === '' || segment === '.' || segment === '..');
}

function isPlainObject(value) {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

export function extractReferencedIcons(rawManifest, sourceLabel = 'package.json') {
  let manifest;
  try {
    manifest = JSON.parse(rawManifest);
  } catch (error) {
    throw new Error(`Invalid JSON in ${sourceLabel}`, { cause: error });
  }
  if (!isPlainObject(manifest)) {
    throw new Error(`Invalid manifest object in ${sourceLabel}`);
  }
  const icons = [];
  if (typeof manifest.icon !== 'string' || !manifest.icon.trim()) {
    throw new Error(`Missing or invalid "icon" in ${sourceLabel}`);
  }
  icons.push(manifest.icon);
  if (manifest.contributes !== undefined) {
    if (!isPlainObject(manifest.contributes)) {
      throw new Error(`Invalid "contributes" in ${sourceLabel}`);
    }
    const { viewsContainers } = manifest.contributes;
    if (viewsContainers !== undefined) {
      if (!isPlainObject(viewsContainers)) {
        throw new Error(`Invalid "contributes.viewsContainers" in ${sourceLabel}`);
      }
      for (const containers of Object.values(viewsContainers)) {
        if (!Array.isArray(containers)) {
          throw new Error(`Invalid view container list in ${sourceLabel}`);
        }
        for (const container of containers) {
          if (!isPlainObject(container) || typeof container.icon !== 'string' || !container.icon.trim()) {
            throw new Error(`Missing or invalid view container icon in ${sourceLabel}`);
          }
          icons.push(container.icon);
        }
      }
    }
  }
  const normalized = icons.map((path) => path.replace(/^\.\//, ''));
  for (const icon of normalized) {
    if (!ALLOWED_ICON_PATH.test(icon) || hasUnsafePathSegments(icon)) {
      throw new Error(`Unsafe or disallowed icon path in ${sourceLabel}: ${icon}`);
    }
  }
  return normalized;
}

function readCheckoutManifest() {
  return readFileSync(new URL('../package.json', import.meta.url), 'utf8');
}

function assertSafeEntries(files, label) {
  const unsafe = files.filter((file) => hasUnsafePathSegments(file));
  if (unsafe.length) { throw new Error(`Unsafe ${label}:\n${unsafe.join('\n')}`); }
  const seen = new Set();
  const duplicates = [];
  for (const file of files) {
    if (seen.has(file)) { duplicates.push(file); }
    seen.add(file);
  }
  if (duplicates.length) { throw new Error(`Duplicate ${label}:\n${duplicates.join('\n')}`); }
}

function validateEntries(files, { allowed, required, label }) {
  if (!files.length) { throw new Error(`${label} list is empty`); }
  assertSafeEntries(files, label);
  const unexpected = files.filter((file) => !allowed.test(file));
  if (unexpected.length) { throw new Error(`Unexpected ${label}:\n${unexpected.join('\n')}`); }
  for (const entry of required) {
    if (!files.includes(entry)) { throw new Error(`Missing VSIX file: ${entry}`); }
  }
}

export function assertContents(files, options = {}) {
  // Narrower than .vscodeignore on purpose: a new file type fails until it is listed here.
  const manifestText = options.manifestText ?? readCheckoutManifest();
  const manifestSource = options.manifestSource ?? 'package.json';
  const referenced = extractReferencedIcons(manifestText, manifestSource);
  validateEntries(files, {
    allowed: ALLOWED_INPUTS,
    required: ['package.json', 'README.md', 'CHANGELOG.md', 'LICENSE', 'dist/extension.js', ...referenced],
    label: 'VSIX files',
  });
}

export function assertVsixContents(entries, options = {}) {
  // vsce writes README.md/CHANGELOG.md lowercase, LICENSE as LICENSE.txt, and
  // places extension files under extension/ alongside the two package metadata files.
  const baseRequired = [
    '[Content_Types].xml',
    'extension.vsixmanifest',
    ARCHIVE_MANIFEST_ENTRY,
    'extension/readme.md',
    'extension/changelog.md',
    'extension/LICENSE.txt',
    'extension/dist/extension.js',
  ];
  validateEntries(entries, {
    allowed: ALLOWED_VSIX_ENTRIES,
    required: baseRequired,
    label: 'VSIX archive entries',
  });
  const manifestText = options.manifestText;
  if (typeof manifestText !== 'string') {
    throw new Error('Archived extension/package.json contents are required to verify a VSIX');
  }
  const referenced = extractReferencedIcons(manifestText, ARCHIVE_MANIFEST_ENTRY).map((path) => `extension/${path}`);
  for (const entry of referenced) {
    if (!entries.includes(entry)) { throw new Error(`Missing VSIX file: ${entry}`); }
  }
}

function resolveExistingVsix(vsixPath) {
  if (!vsixPath) { throw new Error('VSIX archive path is required'); }
  const resolved = resolve(vsixPath);
  let stats;
  try {
    stats = statSync(resolved);
  } catch (error) {
    throw new Error(`VSIX archive not found: ${resolved}`, { cause: error });
  }
  if (!stats.isFile()) { throw new Error(`VSIX path is not a file: ${resolved}`); }
  return resolved;
}

function runUnzip(args, resolved, message, extraOptions = {}) {
  try {
    return execFileSync('unzip', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...extraOptions });
  } catch (error) {
    const stderr = typeof error?.stderr === 'string' ? error.stderr.trim() : '';
    const stdout = typeof error?.stdout === 'string' ? error.stdout.trim() : '';
    const detail = stderr || stdout || (error instanceof Error ? error.message : String(error));
    throw new Error(`${message} ${resolved}: ${detail}`, { cause: error });
  }
}

function readZipBuffer(resolved) {
  let fd;
  try {
    fd = openSync(resolved, 'r');
    const stats = fstatSync(fd);
    if (!stats.isFile()) {
      throw new Error(`VSIX path is not a file: ${resolved}`);
    }
    if (stats.size > MAX_VSIX_BYTES) {
      throw new Error(`Failed to read VSIX archive ${resolved}: archive exceeds ${MAX_VSIX_BYTES} byte limit`);
    }
    const buf = readFileSync(fd);
    if (buf.length > MAX_VSIX_BYTES) {
      throw new Error(`Failed to read VSIX archive ${resolved}: archive exceeds ${MAX_VSIX_BYTES} byte limit`);
    }
    return buf;
  } catch (error) {
    if (error instanceof Error && (error.message.startsWith('VSIX path is not a file:') || error.message.startsWith('Failed to read VSIX archive '))) {
      throw error;
    }
    throw new Error(`Failed to read VSIX archive ${resolved}: ${error instanceof Error ? error.message : String(error)}`, { cause: error });
  } finally {
    if (fd !== undefined) {
      closeSync(fd);
    }
  }
}

function findZipEocdOffset(buf, resolved) {
  if (buf.length < ZIP_EOCD_MIN_SIZE) {
    throw new Error(`Failed to read VSIX archive ${resolved}: file is too small to be a ZIP archive`);
  }
  const minOffset = Math.max(0, buf.length - ZIP_EOCD_MIN_SIZE - ZIP_MAX_COMMENT_BYTES);
  for (let offset = buf.length - ZIP_EOCD_MIN_SIZE; offset >= minOffset; offset--) {
    if (buf.readUInt32LE(offset) === ZIP_EOCD_SIGNATURE) {
      const commentLen = buf.readUInt16LE(offset + 20);
      if (offset + ZIP_EOCD_MIN_SIZE + commentLen === buf.length) {
        return offset;
      }
    }
  }
  throw new Error(`Failed to read VSIX archive ${resolved}: end of central directory record not found`);
}

function readZipEntryNames(buf, resolved) {
  const eocdOffset = findZipEocdOffset(buf, resolved);
  const diskNumber = buf.readUInt16LE(eocdOffset + 4);
  const cdDisk = buf.readUInt16LE(eocdOffset + 6);
  const diskEntries = buf.readUInt16LE(eocdOffset + 8);
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  if (diskNumber !== 0 || cdDisk !== 0) {
    throw new Error(`Failed to read VSIX archive ${resolved}: multi-disk ZIP archives are not supported`);
  }
  if (diskEntries === 0xffff || totalEntries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) {
    throw new Error(`Failed to read VSIX archive ${resolved}: ZIP64 archives are not supported`);
  }
  if (diskEntries !== totalEntries) {
    throw new Error(`Failed to read VSIX archive ${resolved}: inconsistent ZIP central directory entry count`);
  }
  if (totalEntries === 0) {
    throw new Error(`Failed to read VSIX archive ${resolved}: archive contains no entries`);
  }
  const cdEnd = cdOffset + cdSize;
  if (cdEnd !== eocdOffset) {
    throw new Error(`Failed to read VSIX archive ${resolved}: central directory bounds do not match archive`);
  }

  const entries = [];
  const seenLocalOffsets = new Set();
  let pos = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (pos + ZIP_CD_MIN_SIZE > cdEnd) {
      throw new Error(`Failed to read VSIX archive ${resolved}: truncated central directory header`);
    }
    if (buf.readUInt32LE(pos) !== ZIP_CD_SIGNATURE) {
      throw new Error(`Failed to read VSIX archive ${resolved}: invalid central directory header signature`);
    }
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const diskNumberStart = buf.readUInt16LE(pos + 34);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const nextPos = pos + ZIP_CD_MIN_SIZE + nameLen + extraLen + commentLen;
    if (nextPos > cdEnd) {
      throw new Error(`Failed to read VSIX archive ${resolved}: truncated central directory entry`);
    }
    if (diskNumberStart !== 0) {
      throw new Error(`Failed to read VSIX archive ${resolved}: multi-disk ZIP entries are not supported`);
    }
    if (localHeaderOffset === 0xffffffff) {
      throw new Error(`Failed to read VSIX archive ${resolved}: ZIP64 entry offsets are not supported`);
    }
    if (seenLocalOffsets.has(localHeaderOffset)) {
      throw new Error(`Failed to read VSIX archive ${resolved}: duplicate local file header offset`);
    }
    seenLocalOffsets.add(localHeaderOffset);

    const nameBytes = buf.subarray(pos + ZIP_CD_MIN_SIZE, pos + ZIP_CD_MIN_SIZE + nameLen);
    if (nameBytes.includes(0)) {
      throw new Error(`Failed to read VSIX archive ${resolved}: embedded NUL byte in ZIP entry name`);
    }
    let name;
    try {
      name = utf8Decoder.decode(nameBytes);
    } catch (error) {
      throw new Error(`Failed to read VSIX archive ${resolved}: invalid UTF-8 in ZIP entry name`, { cause: error });
    }

    if (localHeaderOffset + ZIP_LFH_MIN_SIZE > cdOffset) {
      throw new Error(`Failed to read VSIX archive ${resolved}: truncated local file header for ${name}`);
    }
    if (buf.readUInt32LE(localHeaderOffset) !== ZIP_LFH_SIGNATURE) {
      throw new Error(`Failed to read VSIX archive ${resolved}: invalid local file header signature for ${name}`);
    }
    const lfhNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lfhExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const lfhDataStart = localHeaderOffset + ZIP_LFH_MIN_SIZE + lfhNameLen + lfhExtraLen;
    if (lfhDataStart > cdOffset) {
      throw new Error(`Failed to read VSIX archive ${resolved}: truncated local file header entry for ${name}`);
    }
    const lfhNameBytes = buf.subarray(localHeaderOffset + ZIP_LFH_MIN_SIZE, localHeaderOffset + ZIP_LFH_MIN_SIZE + lfhNameLen);
    if (!lfhNameBytes.equals(nameBytes)) {
      throw new Error(`Failed to read VSIX archive ${resolved}: local file header name mismatch for ${name}`);
    }

    entries.push(name);
    pos = nextPos;
  }

  if (pos !== cdEnd) {
    throw new Error(`Failed to read VSIX archive ${resolved}: unexpected trailing central directory bytes`);
  }
  return entries;
}

export function listVsixFiles(vsixPath) {
  const resolved = resolveExistingVsix(vsixPath);
  const buf = readZipBuffer(resolved);
  return readZipEntryNames(buf, resolved);
}

export function testVsixIntegrity(vsixPath) {
  const resolved = resolveExistingVsix(vsixPath);
  runUnzip(['-tqq', '--', resolved], resolved, 'VSIX archive integrity check failed for');
}

export function readVsixManifest(vsixPath) {
  const resolved = resolveExistingVsix(vsixPath);
  return runUnzip(['-p', '--', resolved, ARCHIVE_MANIFEST_ENTRY], resolved, `Failed to read ${ARCHIVE_MANIFEST_ENTRY} from`, {
    maxBuffer: MAX_MANIFEST_BYTES,
  });
}

export function verifyVsixArchive(vsixPath) {
  const entries = listVsixFiles(vsixPath);
  // Fail fast on unexpected, missing, duplicate or unsafe entries before decompressing payloads.
  validateEntries(entries, {
    allowed: ALLOWED_VSIX_ENTRIES,
    required: [
      '[Content_Types].xml',
      'extension.vsixmanifest',
      ARCHIVE_MANIFEST_ENTRY,
      'extension/readme.md',
      'extension/changelog.md',
      'extension/LICENSE.txt',
      'extension/dist/extension.js',
    ],
    label: 'VSIX archive entries',
  });
  testVsixIntegrity(vsixPath);
  // Read icon references from the archived manifest, not the workflow checkout.
  const manifestText = readVsixManifest(vsixPath);
  assertVsixContents(entries, { manifestText });
  return entries;
}

export function parseArgs(argv) {
  if (argv.length === 0) {
    return { mode: 'inputs' };
  }
  if (argv[0] === '--vsix') {
    if (argv.length !== 2 || !argv[1]) {
      throw new Error('Usage: check-vsix-contents.mjs [--vsix <path>]');
    }
    return { mode: 'vsix', vsixPath: argv[1] };
  }
  if (argv[0].startsWith('--vsix=')) {
    const vsixPath = argv[0].slice('--vsix='.length);
    if (argv.length !== 1 || !vsixPath) {
      throw new Error('Usage: check-vsix-contents.mjs [--vsix <path>]');
    }
    return { mode: 'vsix', vsixPath };
  }
  if (argv.length === 1 && !argv[0].startsWith('-')) {
    return { mode: 'vsix', vsixPath: argv[0] };
  }
  throw new Error(`Unexpected arguments: ${argv.join(' ')}\nUsage: check-vsix-contents.mjs [--vsix <path>]`);
}

const isDirectRun = Boolean(process.argv[1]) && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isDirectRun) {
  const args = parseArgs(process.argv.slice(2));
  if (args.mode === 'vsix') {
    const entries = verifyVsixArchive(args.vsixPath);
    console.log(`Verified ${entries.length} VSIX archive entries in ${args.vsixPath}`);
  } else {
    const { listFiles, PackageManager } = await import('@vscode/vsce');
    const files = await listFiles({ packageManager: PackageManager.None });
    assertContents(files);
    console.log(`Verified ${files.length} VSIX files`);
  }
}
