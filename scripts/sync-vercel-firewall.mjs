#!/usr/bin/env node
// Sync ChatProb's Vercel Pro WAF edge rate-limiting rules directly from
// lib/rateLimit.js so edge rules and app-level constants stay in lockstep.
//
// Usage:
//   node scripts/sync-vercel-firewall.mjs                   # dry-run (default)
//   node scripts/sync-vercel-firewall.mjs --log-only        # dry-run in log-only mode
//   node scripts/sync-vercel-firewall.mjs --apply --log-only # observe real traffic first
//   node scripts/sync-vercel-firewall.mjs --apply           # enforce HTTP 429 at edge

import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { buildVercelFirewallRules } from '../lib/rateLimit.js';

const RULE_ID_PREFIX = 'chatprob_';
const RULE_NAME_PREFIX = 'ChatProb ';
const PUT_TOP_LEVEL_KEYS = ['managedRules', 'crs', 'rulesets', 'botIdEnabled', 'logHeaders'];

function readLinkedProject() {
  const path = new URL('../.vercel/project.json', import.meta.url);
  if (!existsSync(path)) return {};
  return JSON.parse(readFileSync(path, 'utf8'));
}

function parseArgs(argv) {
  const linked = readLinkedProject();
  const options = {
    apply: false,
    logOnly: false,
    projectId: linked.projectId || '',
    teamId: linked.orgId || '',
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--apply') options.apply = true;
    else if (arg === '--log-only') options.logOnly = true;
    else if (arg === '--project-id' && argv[i + 1]) options.projectId = argv[++i];
    else if (arg === '--team-id' && argv[i + 1]) options.teamId = argv[++i];
  }
  return options;
}

function runVercelApi(endpoint, { method = 'GET', body = null } = {}) {
  const args = ['api', endpoint, '--method', method];
  if (body !== null) args.push('--input', '-');
  return spawnSync('vercel', args, {
    encoding: 'utf8',
    input: body === null ? undefined : JSON.stringify(body),
  });
}

function endpointWithQuery(path, { projectId, teamId }) {
  const params = new URLSearchParams({ projectId });
  if (teamId) params.set('teamId', teamId);
  return `${path}?${params.toString()}`;
}

export function isManagedRule(rule) {
  const id = String(rule?.id || '');
  const name = String(rule?.name || '');
  return id.startsWith(RULE_ID_PREFIX) || name.startsWith(RULE_NAME_PREFIX);
}

// Parse the result of GET /v1/security/firewall/config/active safely.
// Distinguishes a true "not configured yet" 404 from API/auth/parse errors so
// we never overwrite an existing firewall config after a failed read.
export function parseActiveFirewallResponse({ status, stdout = '', stderr = '' }) {
  const combined = `${stdout}\n${stderr}`;
  let parsed = null;
  if (stdout.trim()) {
    try {
      parsed = JSON.parse(stdout);
    } catch {
      parsed = null;
    }
  }

  const errorCode = parsed?.error?.code || '';
  const errorMessage = String(parsed?.error?.message || combined);
  const isNotFound =
    /seawall config not found/i.test(errorMessage)
    || /firewall config(?:uration)? not found/i.test(errorMessage)
    || (errorCode === 'not_found' && /(?:seawall|firewall)/i.test(errorMessage));

  if (status !== 0 || parsed?.error) {
    if (isNotFound) return { ok: true, config: null, isInitial: true };
    return {
      ok: false,
      error: (parsed?.error?.message || stderr || stdout || 'Failed to read active Vercel Firewall config.').trim(),
    };
  }

  if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.rules)) {
    return {
      ok: false,
      error: 'Unexpected response when reading active Vercel Firewall config (missing rules array).',
    };
  }

  return { ok: true, config: parsed, isInitial: false };
}

export function mergeFirewallConfig(existingConfig, managedRules) {
  const base = existingConfig && typeof existingConfig === 'object' ? existingConfig : {};
  const preservedRules = Array.isArray(base.rules)
    ? base.rules.filter((rule) => !isManagedRule(rule))
    : [];

  const merged = {
    firewallEnabled: typeof base.firewallEnabled === 'boolean' ? base.firewallEnabled : true,
  };
  for (const key of PUT_TOP_LEVEL_KEYS) {
    if (base[key] !== undefined) merged[key] = base[key];
  }
  merged.ips = Array.isArray(base.ips) ? base.ips : [];
  merged.rules = [...preservedRules, ...managedRules];
  return merged;
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  const action = options.logOnly ? 'log' : 'rate_limit';
  const managedRules = buildVercelFirewallRules({ action });

  let existingConfig = null;
  if (options.projectId) {
    const activeUrl = endpointWithQuery('/v1/security/firewall/config/active', options);
    const activeRes = parseActiveFirewallResponse(runVercelApi(activeUrl, { method: 'GET' }));
    if (!activeRes.ok) {
      if (options.apply) {
        console.error(`Refusing to overwrite Vercel Firewall config: ${activeRes.error}`);
        process.exit(1);
      }
      console.error(`Warning: could not read active config (${activeRes.error}); showing fresh preview.`);
    } else {
      existingConfig = activeRes.config;
    }
  } else if (options.apply) {
    console.error('Missing projectId. Run `vercel link` or pass --project-id <id>.');
    process.exit(1);
  }

  const nextPayload = mergeFirewallConfig(existingConfig, managedRules);

  if (!options.apply) {
    console.log(JSON.stringify(nextPayload, null, 2));
    console.error(
      `\nDry run (${action}): ${managedRules.length} ChatProb WAF rules ready. Pass --apply to sync to Vercel.`,
    );
    return;
  }

  const putUrl = endpointWithQuery('/v1/security/firewall/config', options);
  const putRes = runVercelApi(putUrl, { method: 'PUT', body: nextPayload });
  if (putRes.status !== 0) {
    console.error(putRes.stderr || putRes.stdout || 'Failed to update Vercel Firewall configuration.');
    process.exit(putRes.status || 1);
  }
  console.log(putRes.stdout.trim() || `Synced ${managedRules.length} ChatProb WAF rules (${action}).`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
