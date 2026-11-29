#!/usr/bin/env node
// Creates (or tops up) a "Dashboard" project in Helm's Tasks app with the setup checklist.
//
//   HELM_URL=https://helm.example.com HELM_TOKEN=helm_pat_... node scripts/seed-checklist.mjs
//
// Falls back to ~/.config/helm/codeburn.json for the address and token. Safe to run again:
// tasks that already exist (matched by title) are left alone, including ones you have completed.

import { readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

const PROJECT = 'Dashboard';

/** [title, priority (1 = highest), footnotes] */
const STEPS = [
  ['Deploy Helm on the Docker server', 1, 'docker compose up -d --build\nFirst account created becomes the admin'],
  ['Set HELM_SECRET_KEY for the container', 1, 'Encrypts stored provider keys and the Infisical client secret\nWithout it the key sits in the data volume beside the database'],
  ['Put Helm behind HTTPS', 1, 'Reverse proxy must set X-Forwarded-Proto and X-Forwarded-For'],
  ['Back up the helm-data volume', 2, 'Everything is in /data/helm.db (plus /data/helm.key if HELM_SECRET_KEY is not set)'],
  ['Invite friends', 2, 'Settings → Invites: one link per person, valid 7 days'],
  ['Set up CodeBurn', 1, 'Settings → API tokens: create a read & write token\nInstall the push script from the Code burn page on each machine\nAdd the cron line so it pushes every 15 minutes\nCheck the machine shows as "reporting" on the Code burn page'],
  ['Set a CodeBurn monthly budget', 3, 'codeburn budget --monthly <amount> on the machine that pushes'],
  ['Connect Hermes', 2, 'Create a token for it, then point it at /api/mcp (see Settings → API tokens → How agents connect)'],
  ['Connect Infisical', 2, 'Machine identity with Universal Auth and read-only access\nSecrets vault → Connect project'],
  ['Add API cost providers', 2, 'Anthropic and OpenAI need admin keys; OpenRouter needs a management key\nUse a manual entry for anything else'],
  ['Subscribe to feeds', 3, 'Feeds → paste an RSS or Atom address'],
  ['Follow changelogs', 3, 'Changelogs → owner/repo for GitHub releases'],
  ['Set up the SSH terminal', 2, 'Helm must be on HTTPS at its final address first: the passkey is tied to that address\nTerminal → Create SSH passkey (saved in Bitwarden)\nOn the server: add the key line to ~/.ssh/authorized_keys\nOn the server: add the PubkeyAcceptedAlgorithms line to sshd_config and reload sshd\nTerminal → add the server and connect'],
  ['Pick a theme and arrange the Overview', 3, 'Settings → Appearance; Overview → Customize'],
];

const fail = (m) => {
  console.error(`seed-checklist: ${m}`);
  process.exit(1);
};

let saved = {};
try {
  saved = JSON.parse(await readFile(join(process.env.XDG_CONFIG_HOME || join(homedir(), '.config'), 'helm', 'codeburn.json'), 'utf8'));
} catch {}
const url = (process.env.HELM_URL || saved.url || '').replace(/\/+$/, '');
const token = process.env.HELM_TOKEN || saved.token;
if (!url || !token) fail('set HELM_URL and HELM_TOKEN (a read & write token from Settings → API tokens)');

async function call(method, path, body) {
  let res;
  try {
    res = await fetch(`${url}/api${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (e) {
    fail(`could not reach ${url}: ${e.cause?.message ?? e.message}`);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) fail(`${method} ${path} answered ${res.status}: ${data?.error ?? res.statusText}`);
  return data;
}

const projects = await call('GET', '/projects');
const project = projects.find((p) => p.name === PROJECT && p.role === 'owner') ?? (await call('POST', '/projects', { name: PROJECT }));
const existing = new Set((await call('GET', `/projects/${project.id}/todos`)).map((t) => t.title));

let added = 0;
for (const [title, priority, footnotes] of STEPS) {
  if (existing.has(title)) continue;
  await call('POST', `/projects/${project.id}/todos`, { title, priority, footnotes });
  added++;
}
console.log(`seed-checklist: "${PROJECT}" has ${STEPS.length} steps (${added} added, ${STEPS.length - added} already there) — ${url}/todos?project=${project.id}`);
