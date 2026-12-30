// Compile a dated browser release-gate evidence record from a Playwright run.
//
//   node scripts/browser-gate-evidence.mjs                 # print a summary, write test-results/browser-gate/evidence.json
//   node scripts/browser-gate-evidence.mjs --out docs/releases/browser-gates
//                                                          # also keep a dated copy: YYYY-MM-DD-<release>.json
//   node scripts/browser-gate-evidence.mjs --write-a11y-baseline
//                                                          # only after fixing issues: shrink the known-violation baseline
//
// The record binds results to the exact build (release hash, app version,
// commit) and the measuring machine. Manual checks are copied from
// tests/browser/manual-checks.json and are never marked as run here.
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const args = process.argv.slice(2);
const option = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : undefined; };
const readJSON = async path => JSON.parse(await readFile(join(root, path), 'utf8'));
const git = (...command) => { try { return execFileSync('git', command, {cwd: root, encoding: 'utf8'}).trim(); } catch { return null; } };

export function collectResults(report) {
  const checks = [], evidence = {};
  const walk = (suite, file) => {
    for (const child of suite.suites ?? []) walk(child, child.file ?? file);
    for (const spec of suite.specs ?? []) for (const run of spec.tests ?? []) {
      const result = run.results?.at(-1);
      const status = result?.status ?? 'not-run';
      checks.push({id: `${spec.file ?? file} › ${spec.title}`, status: status === 'passed' ? 'pass' : status === 'skipped' ? 'skipped' : 'fail', durationMs: result?.duration ?? null, error: status === 'passed' ? null : (result?.error?.message ?? '').replace(/\u001b\[[0-9;]*m/g, '').split('\n').slice(0, 6).join('\n')});
      for (const attachment of result?.attachments ?? []) if (attachment.name.startsWith('evidence:') && attachment.body) evidence[attachment.name.slice('evidence:'.length)] = JSON.parse(Buffer.from(attachment.body, 'base64').toString('utf8'));
    }
  };
  for (const suite of report.suites ?? []) walk(suite, suite.file);
  return {checks, evidence};
}

export function summarizeAccessibility(evidence) {
  const views = Object.entries(evidence).filter(([name]) => name.startsWith('axe-')).map(([, body]) => body);
  const known = {}, regressions = [];
  for (const view of views) {
    for (const item of view.known ?? []) known[item.key] = 1;
    regressions.push(...(view.regressions ?? []));
  }
  const byRule = {};
  for (const key of Object.keys(known)) { const rule = key.split('|')[1]; byRule[rule] = (byRule[rule] ?? 0) + 1; }
  return {axeVersion: views[0]?.axeVersion ?? null, tags: views[0]?.tags ?? [], viewsAudited: views.map(view => view.view), regressions, knownFailures: {byRule, patterns: Object.keys(known).length, keys: Object.keys(known).sort()}};
}

/**
 * The shrunken baseline after a fixing run. It refuses to grow (an empty
 * baseline included) and refuses a partial or failing run, whose missing views
 * would otherwise silently drop keys that still fail.
 */
export function nextBaseline(previous, checks, evidence, {allowGrowth = false} = {}) {
  const incomplete = checks.filter(check => check.status !== 'pass');
  if (incomplete.length) throw new Error(`Refusing to rewrite the accessibility baseline from a run with failed or skipped checks:\n${incomplete.map(check => check.id).join('\n')}`);
  const counts = {};
  for (const [name, body] of Object.entries(evidence)) if (name.startsWith('axe-')) Object.assign(counts, body.counts);
  const grew = Object.entries(counts).filter(([key, count]) => count > (previous.known[key] ?? 0));
  if (grew.length && !allowGrowth) throw new Error(`Refusing to enlarge the accessibility baseline (fix these instead):\n${grew.map(([key, count]) => `${key}: ${count}`).join('\n')}`);
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b, 'en')));
}

// A partial/filtered report is useful for debugging but cannot establish
// readiness. Keep failed, missing and skipped evidence visible to reviewers.
export function releaseDecision({checks, accessibility, thresholds, performance, manual, errors = []}) {
  const regressions = checks.filter(check => check.status !== 'pass').map(check => check.id);
  if (!checks.length) regressions.push('No automated browser checks');
  for (const error of errors) regressions.push(error.message ?? 'Playwright run error');
  if (!accessibility.viewsAudited.length) regressions.push('No accessibility audit');
  for (const item of accessibility.regressions) regressions.push(`a11y ${item.key}`);
  for (const [profile, metrics] of Object.entries(thresholds.profiles)) {
    for (const [metric, limit] of Object.entries(metrics)) {
      const check = performance[profile]?.checks?.[metric];
      if (!Number.isFinite(check?.value)) regressions.push(`Missing ${profile} ${metric}`);
      else if (check.pass !== true || check.value > limit) regressions.push(`${profile} ${metric} ${check.value} exceeds ${limit}`);
    }
  }
  const knownOpenFailures = Object.entries(accessibility.knownFailures.byRule).map(([rule, patterns]) => `${rule}: ${patterns} view/pattern pairs (baseline)`);
  const manualChecksNotRun = manual.rows.filter(row => row.status !== 'pass' || !row.tester?.trim() ||
    !row.versions || !row.notes?.trim() || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)).map(row => row.id);
  return {
    automatedGate: regressions.length ? 'fail' : 'pass',
    regressions, knownOpenFailures, manualChecksNotRun,
    releaseReady: !regressions.length && !accessibility.knownFailures.patterns &&
      manual.rows.length > 0 && !manualChecksNotRun.length,
  };
}

async function main() {
  const report = await readJSON('test-results/browser-gate/results.json');
  const {checks, evidence} = collectResults(report);
  if (args.includes('--write-a11y-baseline')) {
    const path = join(root, 'tests/browser/a11y-baseline.json');
    const previous = JSON.parse(await readFile(path, 'utf8'));
    const known = nextBaseline(previous, checks, evidence, {allowGrowth: args.includes('--allow-growth')});
    await writeFile(path, `${JSON.stringify({version: 1, recordedAt: new Date().toISOString().slice(0, 10), note: 'Known WCAG violations when recorded. Each key may only shrink; see docs/BROWSER-RELEASE-GATES.md.', known}, null, 2)}\n`);
    console.log(`Wrote ${Object.keys(known).length} baseline keys to tests/browser/a11y-baseline.json`);
    return;
  }
  const build = await readJSON('dist/build-info.json');
  const app = await readJSON('dist/app-version.json');
  const pkg = await readJSON('package.json');
  const manual = await readJSON('tests/browser/manual-checks.json');
  const thresholds = await readJSON('tests/browser/performance-thresholds.json');
  const performance = Object.fromEntries(Object.entries(evidence).filter(([name]) => name.startsWith('performance-')).map(([name, body]) => [name.slice('performance-'.length), body]));
  const accessibility = summarizeAccessibility(evidence);
  const failed = checks.filter(check => check.status === 'fail');
  const now = new Date();
  const record = {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    release: {
      releaseVersion: build.version, appVersion: app.version, packageVersion: pkg.version,
      commit: process.env.GITHUB_SHA ?? git('rev-parse', 'HEAD'), workingTreeClean: git('status', '--porcelain') === '',
      ci: process.env.GITHUB_RUN_ID ? {runId: process.env.GITHUB_RUN_ID, repository: process.env.GITHUB_REPOSITORY ?? null} : null,
    },
    environment: Object.values(performance)[0]?.device ?? null,
    playwright: report.config?.version ?? null,
    automated: {total: checks.length, passed: checks.filter(check => check.status === 'pass').length, failed: failed.length, skipped: checks.filter(check => check.status === 'skipped').length, checks},
    accessibility,
    performance: {thresholdStatus: thresholds.status, profiles: performance},
    offline: Object.fromEntries(Object.entries(evidence).filter(([name]) => /^(offline|upgrade)/.test(name))),
    manual: manual.rows,
    // A failed automated check is a regression. Known accessibility failures and
    // manual checks that have not been run keep the release decision open.
    decision: releaseDecision({checks, accessibility, thresholds, performance, manual, errors: report.errors}),
  };
  await mkdir(join(root, 'test-results/browser-gate'), {recursive: true});
  await writeFile(join(root, 'test-results/browser-gate/evidence.json'), `${JSON.stringify(record, null, 2)}\n`);
  const out = option('--out');
  if (out) {
    const directory = resolve(root, out);
    await mkdir(directory, {recursive: true});
    const file = join(directory, `${now.toISOString().slice(0, 10)}-${build.version}.json`);
    await writeFile(file, `${JSON.stringify(record, null, 2)}\n`);
    console.log(`Evidence: ${file}`);
  }
  console.log(`Release ${build.version} (app ${app.version.slice(0, 12)}): ${record.automated.passed}/${record.automated.total} automated checks passed; ${record.decision.regressions.length} regression(s); known open failures: ${record.decision.knownOpenFailures.join('; ') || 'none'}; manual checks not run: ${record.decision.manualChecksNotRun.length}.`);
  if (record.decision.regressions.length) process.exitCode = 1;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
