import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
import {applyReviewedUpdate, ALLOWED_FILES} from '../apply_reviewed_catalogue_update.mjs';
import {createReviewedReceipt} from '../reviewed_update_receipt.mjs';

const C = 'data/kataloske-stavke.json', P = 'data/biljke.json', N = 'data/rasadnici.json';
const S = 'scripts/catalog-scope.json', R = 'scripts/price-sources.json', T = 'data/price-sync-status.json';
const M = 'data/reviewed-update.json';
const encode = value => Buffer.from(JSON.stringify(value) + '\n');
const hash = value => createHash('sha256').update(value).digest('hex');
const gitBlob = bytes => createHash('sha1').update(Buffer.concat([Buffer.from('blob ' + bytes.length + '\0'), bytes])).digest('hex');
const sourceSha = '1'.repeat(64);
const newOffer = () => ({id: 'record-new', plantId: 'plant-a', nurseryId: 'nursery-a', price: 12, currency: 'EUR', sourceAmount: 12, sourceCurrency: 'EUR', unit: 'kom', dataOrigin: 'rasadnici-ponude-zip', sourceEvidence: {sourceFile: 'offer.pdf', sourceSha256: sourceSha, page: 1, row: 2}, priceEvidence: {sourceSha256: sourceSha, amount: 12, currency: 'EUR'}});

async function fixture(t) {
  const repo = await fs.mkdtemp(path.join(os.tmpdir(), 'demetra-receipt-test-'));
  t.after(() => fs.rm(repo, {recursive: true, force: true}));
  const git = (...args) => execFileSync('git', ['-C', repo, ...args], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true}).trim();
  git('init', '-q', '--initial-branch=main');
  git('config', 'user.name', 'Receipt test');
  git('config', 'user.email', 'receipt@example.invalid');
  git('config', 'core.autocrlf', 'false');
  const data = {
    [C]: {schemaVersion: 1, updatedAt: '2026-11-30T00:00:00Z', offers: [{id: 'record-old', plantId: 'plant-a', nurseryId: 'nursery-a', price: 10, currency: 'EUR', sourceAmount: 10, sourceCurrency: 'EUR', unit: 'kom', sourceEvidence: {sourceFile: 'old.pdf', sourceSha256: '0'.repeat(64), page: 1, row: 1}, priceEvidence: {sourceSha256: '0'.repeat(64), amount: 10, currency: 'EUR'}, specification: 'Sol 4xv mDb 100-150', additionalParameters: []}]},
    [P]: {schemaVersion: 1, plants: [{id: 'plant-a', latinName: 'Acer griseum'}]},
    [N]: {schemaVersion: 1, nurseries: [{id: 'nursery-a', name: 'Nursery A'}]},
    [S]: {schemaVersion: 1, plants: [{id: 'plant-a', latinName: 'Acer griseum'}], nurseryIds: ['nursery-a'], sources: []},
    [R]: {schemaVersion: 1, scope: {allowedPlantIds: ['plant-a'], allowedNurseryIds: ['nursery-a']}, onlineUpdatesEnabled: false},
    [T]: {schemaVersion: 1, checkedAt: '2026-11-30T00:00:00Z', sourceReadable: true, verificationScope: 'new-or-changed-materials'},
  };
  const write = async (name, bytes) => {await fs.mkdir(path.dirname(path.join(repo, name)), {recursive: true}); await fs.writeFile(path.join(repo, name), bytes);};
  for (const [name, value] of Object.entries(data)) await write(name, encode(value));
  await write(M, encode({previous: true}));
  git('add', '.'); git('commit', '-qm', 'baseline');
  return {repo, data, git, write, base: git('rev-parse', 'HEAD')};
}

async function makeCandidate(f, {version = 2, verifyOnly = false, beforeTrigger, beforeCandidate, displayRepair = false} = {}) {
  const after = structuredClone(f.data[C]);
  const operations = [];
  let reviewedOfferIds = [];
  if (displayRepair) {
    after.offers[0].additionalParameters = [{label: 'Izvorna mera (osa nije navedena)', value: after.offers[0].specification}];
    operations.push({op: 'replace', path: ['offers', 0, 'additionalParameters'], offerId: 'record-old', value: after.offers[0].additionalParameters});
    reviewedOfferIds = ['record-old'];
  } else if (!verifyOnly) {
    const offer = newOffer(); after.offers.push(offer);
    operations.push({op: 'add', path: ['offers', '-'], value: offer});
    reviewedOfferIds = ['record-new'];
  }
  const file = {path: C, format: 'compact', operations};
  if (version === 1) Object.assign(file, {beforeSha256: hash(encode(f.data[C])), afterSha256: hash(encode(after))});
  else file.beforeBlobSha = gitBlob(encode(f.data[C]));
  const manifest = {schemaVersion: version, baseCommit: f.base, reviewedOfferIds, files: verifyOnly ? [] : [file]};
  if (version === 2) manifest.mode = verifyOnly ? 'verify-only' : 'apply';
  await f.write(M, encode(manifest));
  await beforeTrigger?.(f);
  f.git('add', '.'); f.git('commit', '-qm', 'reviewed manifest');
  const trigger = f.git('rev-parse', 'HEAD');
  await applyReviewedUpdate({repo: f.repo, manifest, expectedBase: f.base});
  await beforeCandidate?.(f);
  f.git('add', '.'); f.git('commit', '--allow-empty', '-qm', 'candidate');
  const candidate = f.git('rev-parse', 'HEAD');
  return {repo: f.repo, base: f.base, trigger, candidate, manifest: M};
}

for (const version of [1, 2]) test('receipt independently replays schema ' + version + ' and hashes all six immutable Git files', async t => {
  const f = await fixture(t), args = await makeCandidate(f, {version}), receipt = await createReviewedReceipt(args);
  assert.equal(receipt.kind, 'reviewed-candidate');
  assert.equal(receipt.baseCommit, args.base); assert.equal(receipt.triggerCommit, args.trigger); assert.equal(receipt.candidateCommit, args.candidate);
  assert.equal(receipt.candidateTree, f.git('rev-parse', args.candidate + '^{tree}'));
  assert.equal(receipt.manifestGitBlob, f.git('rev-parse', args.trigger + ':' + M));
  assert.equal(receipt.manifestSha256, hash(await fs.readFile(path.join(f.repo, M))));
  assert.equal(receipt.mode, 'apply');
  assert.deepEqual(receipt.changedPaths, [C]);
  assert.deepEqual(receipt.counts, {before: {plants: 1, nurseries: 1, offers: 1}, after: {plants: 1, nurseries: 1, offers: 2}});
  assert.deepEqual(receipt.validations, {replayedManifest: true, existingRecordsPreserved: true, dataOnly: true});
  assert.equal(receipt.files.length, 6);
  for (const entry of receipt.files) {
    assert.ok(ALLOWED_FILES.includes(entry.path));
    assert.equal(entry.beforeBlobSha, gitBlob(encode(f.data[entry.path])));
    assert.equal(entry.beforeSha256, hash(encode(f.data[entry.path])));
    assert.equal(entry.afterBlobSha, f.git('rev-parse', args.candidate + ':' + entry.path));
    assert.equal(entry.afterSha256, hash(await fs.readFile(path.join(f.repo, entry.path))));
    assert.equal(entry.changed, entry.path === C);
  }
  assert.equal(f.git('status', '--porcelain'), '');
});

test('verification-only exercises candidate publication with no catalogue mutation', async t => {
  const f = await fixture(t), args = await makeCandidate(f, {verifyOnly: true}), receipt = await createReviewedReceipt(args);
  assert.equal(receipt.mode, 'verify-only'); assert.deepEqual(receipt.changedPaths, []);
  assert.deepEqual(receipt.counts.before, receipt.counts.after);
  assert.equal(receipt.candidateTree, f.git('rev-parse', args.trigger + '^{tree}'));
  assert.ok(receipt.files.every(entry => !entry.changed && entry.beforeBlobSha === entry.afterBlobSha && entry.beforeSha256 === entry.afterSha256));
});

test('legacy approved display repair preserves financial fields in receipt replay', async t => {
  const f = await fixture(t), args = await makeCandidate(f, {version: 1, displayRepair: true});
  const receipt = await createReviewedReceipt(args);
  assert.deepEqual(receipt.counts.before, receipt.counts.after);
  assert.equal(receipt.validations.existingRecordsPreserved, true);
});

test('trigger cannot also alter a catalogue file', async t => {
  const f = await fixture(t), args = await makeCandidate(f, {version: 1, beforeTrigger: async g => g.write('index.html', Buffer.from('unexpected code'))});
  await assert.rejects(createReviewedReceipt(args), /Trigger must change only/);
});

for (const filename of ['index.html', '.github/workflows/evil.yml', 'data/exchange-rates.json']) test('reject extra candidate change ' + filename, async t => {
  const f = await fixture(t), args = await makeCandidate(f, {version: 1, beforeCandidate: g => g.write(filename, Buffer.from('unexpected'))});
  await assert.rejects(createReviewedReceipt(args), /outside the replayed data files/);
});

test('candidate cannot change the reviewed manifest', async t => {
  const f = await fixture(t), args = await makeCandidate(f, {version: 1, beforeCandidate: async g => {const value = JSON.parse(await fs.readFile(path.join(g.repo, M))); value.reviewedOfferIds = []; await g.write(M, encode(value));}});
  await assert.rejects(createReviewedReceipt(args), /mutated the reviewed manifest/);
});

test('uncommitted working manifest cannot substitute for the reviewed Git blob', async t => {
  const f = await fixture(t), args = await makeCandidate(f, {version: 1});
  await f.write(M, encode({fake: true}));
  await assert.rejects(createReviewedReceipt(args), /Working manifest differs/);
});

test('altering an old price after application fails exact replay', async t => {
  const f = await fixture(t), args = await makeCandidate(f, {version: 1, beforeCandidate: async g => {const value = JSON.parse(await fs.readFile(path.join(g.repo, C))); value.offers[0].price = 999; await g.write(C, encode(value));}});
  await assert.rejects(createReviewedReceipt(args), /do not match independent manifest replay/);
});

test('omitting the reviewed new offer fails exact replay', async t => {
  const f = await fixture(t), args = await makeCandidate(f, {version: 1, beforeCandidate: g => g.write(C, encode(g.data[C]))});
  await assert.rejects(createReviewedReceipt(args), /do not match independent manifest replay/);
});

test('candidate parent must be the exact trigger, not another descendant', async t => {
  const f = await fixture(t), args = await makeCandidate(f, {version: 1});
  f.git('commit', '--allow-empty', '-qm', 'extra descendant'); args.candidate = f.git('rev-parse', 'HEAD');
  await assert.rejects(createReviewedReceipt(args), /Candidate parent/);
});

test('supplied base must be exact trigger parent', async t => {
  const f = await fixture(t), args = await makeCandidate(f, {version: 1});
  args.base = args.trigger;
  await assert.rejects(createReviewedReceipt(args), /Trigger parent/);
});

test('reject ref expressions and unexpected manifest location', async t => {
  const f = await fixture(t), args = await makeCandidate(f, {version: 1});
  await assert.rejects(createReviewedReceipt({...args, candidate: 'HEAD'}), /exact commit SHA/);
  await assert.rejects(createReviewedReceipt({...args, manifest: 'data/../index.html'}), /Unexpected manifest path/);
});

test('data executable mode is rejected even when the bytes match replay', async t => {
  const f = await fixture(t), args = await makeCandidate(f, {version: 1});
  f.git('reset', '--soft', args.trigger);
  f.git('update-index', '--chmod=+x', C); f.git('commit', '-qm', 'candidate with wrong data mode');
  args.candidate = f.git('rev-parse', 'HEAD');
  await assert.rejects(createReviewedReceipt(args), /nonregular data blob/);
});

test('CLI emits compact receipt and leaves repository untouched', async t => {
  const f = await fixture(t), args = await makeCandidate(f, {version: 1});
  const outDir = await fs.mkdtemp(path.join(os.tmpdir(), 'demetra-receipt-output-')); t.after(() => fs.rm(outDir, {recursive: true, force: true}));
  const out = path.join(outDir, 'receipt.json');
  const script = fileURLToPath(new URL('../reviewed_update_receipt.mjs', import.meta.url));
  const stdout = execFileSync(process.execPath, [script, '--repo', args.repo, '--base', args.base, '--trigger', args.trigger, '--candidate', args.candidate, '--manifest', M, '--out', out], {encoding: 'utf8', windowsHide: true});
  assert.ok(stdout.startsWith('DEMETRA_REVIEWED_RECEIPT '));
  assert.deepEqual(JSON.parse(stdout.slice('DEMETRA_REVIEWED_RECEIPT '.length)), JSON.parse(await fs.readFile(out)));
  assert.equal(f.git('status', '--porcelain'), '');
});
