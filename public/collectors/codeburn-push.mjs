#!/usr/bin/env node
// Pushes this machine's CodeBurn usage to a Helm dashboard.
//
// Needs Node 18+ and the `codeburn` CLI on PATH. No other dependencies.
//
//   HELM_URL=https://helm.example.com HELM_TOKEN=helm_pat_... node codeburn-push.mjs
//
// Settings come from the environment, or from ~/.config/helm/codeburn.json:
//   { "url": "https://helm.example.com", "token": "helm_pat_...", "device": "laptop" }
//
// Flags: --dry-run  print what would be sent, send nothing
//        --device <name>  name shown in Helm (default: this machine's hostname)
//
// What is sent: totals, per-day totals, per-model and per-project totals (project
// names, never folder paths) for today, 7 days, 30 days and this month, and any
// budgets set with `codeburn budget`. Nothing about individual sessions or prompts.

import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { homedir, hostname } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);

const configDir = process.env.XDG_CONFIG_HOME || (process.platform === 'win32' && process.env.APPDATA) || join(homedir(), '.config');
const readJson = async (path) => {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return null;
  }
};

const fail = (message) => {
  console.error(`codeburn-push: ${message}`);
  process.exit(1);
};

const codeburn = async (...cmd) => {
  try {
    const { stdout } = await run('codeburn', cmd, { maxBuffer: 256 * 1024 * 1024, shell: process.platform === 'win32' });
    return stdout;
  } catch (e) {
    fail(e.code === 'ENOENT' ? 'the `codeburn` command was not found on PATH' : `codeburn ${cmd.join(' ')} failed: ${e.message}`);
  }
};

const n = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);

/** Keeps only the totals Helm shows; drops paths, sessions, tools and shell commands. */
function trim(report) {
  const o = report.overview ?? {};
  const t = o.tokens ?? {};
  return {
    cost: n(o.cost),
    calls: n(o.calls),
    sessions: n(o.sessions),
    tokens: { input: n(t.input), output: n(t.output), cacheRead: n(t.cacheRead), cacheWrite: n(t.cacheWrite) },
    daily: (report.daily ?? []).slice(-100).map((d) => ({ date: d.date, cost: n(d.cost), calls: n(d.calls) })),
    models: (report.models ?? [])
      .slice(0, 200)
      .map((m) => ({ name: String(m.name).slice(0, 200), cost: n(m.cost), calls: n(m.calls), tokens: n(m.inputTokens) + n(m.outputTokens) })),
    projects: (report.projects ?? [])
      .slice(0, 500)
      .map((p) => ({ name: String(p.name).slice(0, 200), cost: n(p.cost), calls: n(p.calls) })),
  };
}

async function readBudget() {
  const config = await readJson(join(configDir, 'codeburn', 'config.json'));
  const b = config?.budget;
  if (!b) return null;
  const amount = (v) => (n(v) > 0 ? n(v) : null);
  return { daily: amount(b.daily), weekly: amount(b.weekly), monthly: amount(b.monthly) };
}

const settings = (await readJson(join(configDir, 'helm', 'codeburn.json'))) ?? {};
const url = (process.env.HELM_URL || settings.url || '').replace(/\/+$/, '');
const token = process.env.HELM_TOKEN || settings.token;
const dryRun = flag('--dry-run');
if (!dryRun && (!url || !token)) fail('set HELM_URL and HELM_TOKEN, or create ~/.config/helm/codeburn.json');

const periods = {};
let currency = 'USD';
for (const key of ['today', 'week', '30days', 'month']) {
  const report = JSON.parse(await codeburn('report', '--format', 'json', '--period', key));
  periods[key] = trim(report);
  currency = report.currency || currency;
}

const now = new Date();
const pad = (v) => String(v).padStart(2, '0');
const payload = {
  version: 1,
  device: String(option('--device') || settings.device || hostname()).slice(0, 80),
  localDate: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
  generatedAt: now.getTime(),
  codeburnVersion: (await codeburn('--version')).trim().slice(0, 40) || null,
  currency,
  budget: await readBudget(),
  periods,
};

if (dryRun) {
  console.log(JSON.stringify(payload, null, 2));
  process.exit(0);
}

let res;
try {
  res = await fetch(`${url}/api/codeburn/ingest`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify(payload),
  });
} catch (e) {
  fail(`could not reach ${url}: ${e.cause?.message ?? e.message}`);
}
if (!res.ok) {
  const body = await res.json().catch(() => null);
  fail(`Helm answered ${res.status}: ${body?.error ?? res.statusText}`);
}
console.log(
  `codeburn-push: sent ${payload.device} — today ${periods.today.cost.toFixed(2)}, 7d ${periods.week.cost.toFixed(2)}, 30d ${periods['30days'].cost.toFixed(2)} ${currency}`,
);
