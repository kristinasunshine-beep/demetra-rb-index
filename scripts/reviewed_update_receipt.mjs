import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {isDeepStrictEqual as equal} from 'node:util';
import {fileURLToPath} from 'node:url';
import {ALLOWED_FILES, prepareReviewedUpdate} from './apply_reviewed_catalogue_update.mjs';

const MANIFEST_PATH = 'data/reviewed-update.json';
const COMMIT = /^[a-f0-9]{40}$/;
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const fail = message => { throw new Error(message); };

// Never trust a mutable working-tree file or a workflow-generated claim as proof
// of the candidate: replay the immutable manifest against its exact Git parent.
export async function createReviewedReceipt({repo, base, trigger, candidate, manifest: manifestPath = MANIFEST_PATH}) {
  for (const value of [base, trigger, candidate]) if (!COMMIT.test(value || '')) fail('Receipt requires exact commit SHA values');
  if (manifestPath.replaceAll('\\', '/') !== MANIFEST_PATH) fail('Unexpected manifest path');
  const root = await fs.realpath(repo);
  const git = (...args) => execFileSync('git', ['--no-replace-objects', '-C', root, ...args], {
    maxBuffer: 128 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
    windowsHide: true,
  });
  const text = (...args) => git(...args).toString('utf8').trim();
  const parents = commit => text('rev-list', '--parents', '-n', '1', commit).split(/\s+/).slice(1);
  const changed = (a, b) => git('diff', '--no-renames', '--name-only', '-z', a, b).toString('utf8').split('\0').filter(Boolean).sort();
  const entry = (commit, filename) => {
    const value = git('ls-tree', '-z', commit, '--', filename).toString('utf8');
    const match = /^(100644) blob ([a-f0-9]{40})\t([^\0]+)\0$/.exec(value);
    if (!match || match[3] !== filename) fail('Missing or nonregular data blob: ' + filename);
    return match[2];
  };
  const read = (commit, filename) => git('cat-file', 'blob', commit + ':' + filename);

  if (!equal(parents(trigger), [base])) fail('Trigger parent is not the exact base commit');
  if (!equal(parents(candidate), [trigger])) fail('Candidate parent is not the exact trigger commit');
  if (!equal(changed(base, trigger), [MANIFEST_PATH])) fail('Trigger must change only the reviewed manifest');
  const manifestGitBlob = entry(trigger, MANIFEST_PATH);
  if (entry(candidate, MANIFEST_PATH) !== manifestGitBlob) fail('Candidate mutated the reviewed manifest');
  const manifestBytes = read(trigger, MANIFEST_PATH);
  if (manifestBytes.length > 4 * 1024 * 1024) fail('Manifest too large');
  const supplied = path.join(root, MANIFEST_PATH);
  if ((await fs.lstat(supplied)).isSymbolicLink() || !(await fs.readFile(supplied)).equals(manifestBytes)) fail('Working manifest differs from the immutable trigger');
  const manifest = JSON.parse(manifestBytes);
  const mode = manifest.mode || 'apply';
  const scratch = await fs.mkdtemp(path.join(os.tmpdir(), 'demetra-reviewed-receipt-'));
  try {
    const before = new Map();
    for (const filename of ALLOWED_FILES) {
      entry(base, filename);
      const bytes = read(base, filename);
      before.set(filename, bytes);
      const target = path.join(scratch, filename);
      await fs.mkdir(path.dirname(target), {recursive: true});
      await fs.writeFile(target, bytes, {flag: 'wx'});
    }
    const replay = await prepareReviewedUpdate({repo: scratch, manifest, expectedBase: base});
    const expected = new Map(replay.changes.map(change => [change.path, change.bytes]));
    const after = new Map();
    const files = [];
    for (const filename of ALLOWED_FILES) {
      const actual = read(candidate, filename);
      const prior = before.get(filename);
      if (!actual.equals(expected.get(filename) || prior)) fail('Candidate bytes do not match independent manifest replay: ' + filename);
      after.set(filename, actual);
      files.push({
        path: filename,
        beforeBlobSha: entry(base, filename),
        beforeSha256: digest(prior),
        afterBlobSha: entry(candidate, filename),
        afterSha256: digest(actual),
        changed: !actual.equals(prior),
      });
    }
    const changedPaths = files.filter(file => file.changed).map(file => file.path).sort();
    if (!equal(changed(trigger, candidate), changedPaths)) fail('Candidate contains changes outside the replayed data files');
    if (mode === 'verify-only' && changedPaths.length) fail('Verification-only candidate must preserve the exact data tree');

    const json = (map, filename) => JSON.parse(map.get(filename));
    const collections = [
      ['plants', 'data/biljke.json', 'plants'],
      ['nurseries', 'data/rasadnici.json', 'nurseries'],
      ['offers', 'data/kataloske-stavke.json', 'offers'],
    ];
    const counts = {before: {}, after: {}};
    for (const [label, filename, key] of collections) {
      const previous = json(before, filename)[key];
      const current = json(after, filename)[key];
      counts.before[label] = previous.length;
      counts.after[label] = current.length;
      if (current.length < previous.length) fail('Candidate removed existing records');
      for (let i = 0; i < previous.length; i++) {
        if (equal(previous[i], current[i])) continue;
        // The engine supports the narrowly approved legacy display repair.
        // Every financial, identity, photo and other parameter field stays exact.
        const old = previous[i], fresh = current[i];
        if (label !== 'offers' || !equal(old.additionalParameters, []) || !old.specification ||
            !equal({...fresh, additionalParameters: []}, old) ||
            !equal(fresh.additionalParameters, [{label: 'Izvorna mera (osa nije navedena)', value: old.specification}]) ||
            !manifest.reviewedOfferIds.includes(old.id)) fail('Candidate changed an existing record outside the reviewed repair');
      }
    }
    return {
      schemaVersion: 1,
      kind: 'reviewed-candidate',
      baseCommit: base,
      triggerCommit: trigger,
      candidateCommit: candidate,
      candidateTree: text('rev-parse', candidate + '^{tree}'),
      manifestGitBlob,
      manifestSha256: digest(manifestBytes),
      mode,
      files,
      counts,
      changedPaths,
      reviewedOfferIds: manifest.reviewedOfferIds,
      validations: {replayedManifest: true, existingRecordsPreserved: true, dataOnly: true},
    };
  } finally {
    await fs.rm(scratch, {recursive: true, force: true});
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const allowed = ['--repo', '--base', '--trigger', '--candidate', '--manifest', '--out'];
  if (args.length !== allowed.length * 2 || args.some((value, i) => i % 2 === 0 && (!allowed.includes(value) || args.indexOf(value) !== i))) fail('Expected each receipt CLI argument exactly once');
  const get = flag => args[args.indexOf(flag) + 1];
  const receipt = await createReviewedReceipt({repo: get('--repo'), base: get('--base'), trigger: get('--trigger'), candidate: get('--candidate'), manifest: get('--manifest')});
  const out = path.resolve(get('--out'));
  const root = await fs.realpath(get('--repo'));
  const relative = path.relative(root, out).replaceAll('\\', '/');
  if (relative === '' || relative === '.git' || relative.startsWith('.git/') || ALLOWED_FILES.includes(relative) || relative === MANIFEST_PATH) fail('Receipt cannot overwrite repository state');
  await fs.writeFile(out, JSON.stringify(receipt) + '\n', {flag: 'wx'});
  console.log('DEMETRA_REVIEWED_RECEIPT ' + JSON.stringify(receipt));
}
