#!/usr/bin/env node
// Catalog freshness check: is the monthly re-verification still landing?
//
// The monthly agent runs on a Mac at home. When that Mac is asleep, logged out
// or replaced, nothing in this repo changes, and nothing here notices. This
// script is the independent check. It reads only `cards.json`, so it runs
// anywhere (the weekly `freshness` workflow runs it on GitHub's runners).
//
// A successful agent run sets `lastVerified` on every card it fetched and
// reviewed, so the age of `lastVerified` is the proof that a run landed.
//
// The catalog counts as overdue when either holds, over active cards only
// (`discontinued` cards are never re-verified):
//   - more than OVERDUE_SHARE of cards were last verified over OVERDUE_DAYS ago
//   - any card was last verified over HARD_LIMIT_DAYS ago, or never
//
// OVERDUE_DAYS allows a monthly run plus two weeks to review and merge its
// pull request. The share lets a few cards an issuer blocked on one run stay
// quiet; the hard limit stops those same cards being skipped forever.
//
// Usage: node scripts/freshness.mjs [cards.json] [--now=<ISO date>]
// Prints a Markdown report. Exit code is 0 either way; when $GITHUB_OUTPUT is
// set it also writes `overdue=true|false` for the workflow to act on.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const OVERDUE_DAYS = 45;
const OVERDUE_SHARE = 0.1;
const HARD_LIMIT_DAYS = 100;
const DAY_MS = 24 * 60 * 60 * 1000;

const args = process.argv.slice(2);
const nowArg = args.find((arg) => arg.startsWith('--now='));
const fileArg = args.find((arg) => !arg.startsWith('--'));
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const cardsPath = fileArg ?? path.join(root, 'cards.json');

const now = nowArg ? new Date(nowArg.slice('--now='.length)) : new Date();
if (Number.isNaN(now.getTime())) {
  console.error(`Not a date: ${nowArg}`);
  process.exit(2);
}

const catalog = JSON.parse(fs.readFileSync(cardsPath, 'utf8'));
const active = catalog.cards.filter((card) => !card.discontinued);
if (active.length === 0) {
  console.error(`${cardsPath} has no active cards`);
  process.exit(2);
}

// Age in whole days, or null when the card was never verified or the date
// does not parse. A date in the future counts as age 0 here; the validator is
// what rejects bad dates.
function ageInDays(card) {
  const verified = new Date(card.lastVerified ?? '');
  if (Number.isNaN(verified.getTime())) return null;
  return Math.max(0, Math.floor((now - verified) / DAY_MS));
}

const rows = active
  .map((card) => ({ id: card.id, issuer: card.issuer, age: ageInDays(card), lastVerified: card.lastVerified ?? null }))
  .sort((a, b) => (b.age ?? Infinity) - (a.age ?? Infinity));

const never = rows.filter((row) => row.age === null);
const overdue = rows.filter((row) => row.age === null || row.age > OVERDUE_DAYS);
const pastHardLimit = rows.filter((row) => row.age === null || row.age > HARD_LIMIT_DAYS);
const overdueShare = overdue.length / active.length;
const isOverdue = overdueShare > OVERDUE_SHARE || pastHardLimit.length > 0;

const ages = rows.filter((row) => row.age !== null).map((row) => row.age);
const newest = ages.length ? Math.min(...ages) : null;
const oldest = ages.length ? Math.max(...ages) : null;
const percent = (share) => `${Math.round(share * 100)}%`;
const date = (value) => (value ? value.slice(0, 10) : 'never');

const byMonth = new Map();
for (const row of rows) {
  const month = row.lastVerified ? row.lastVerified.slice(0, 7) : 'never';
  byMonth.set(month, (byMonth.get(month) ?? 0) + 1);
}

const lines = [];
lines.push(
  isOverdue
    ? `**The catalog is overdue for re-verification.** ${overdue.length} of ${active.length} active cards (${percent(overdueShare)}) were last verified more than ${OVERDUE_DAYS} days ago.`
    : `**The catalog is current.** ${overdue.length} of ${active.length} active cards (${percent(overdueShare)}) were last verified more than ${OVERDUE_DAYS} days ago.`
);
lines.push('');
lines.push(`- Checked: ${now.toISOString().slice(0, 10)}`);
lines.push(`- Catalog version: ${catalog.version}, last updated ${date(catalog.lastUpdated)}`);
if (newest !== null) {
  lines.push(`- Most recent verification: ${newest} days ago. Oldest: ${oldest} days ago.`);
}
if (never.length > 0) lines.push(`- Never verified: ${never.length}`);
lines.push(`- Past the ${HARD_LIMIT_DAYS}-day limit: ${pastHardLimit.length}`);
lines.push('');
lines.push('| Last verified | Cards |');
lines.push('| --- | --- |');
for (const [month, count] of [...byMonth.entries()].sort()) {
  lines.push(`| ${month} | ${count} |`);
}

if (overdue.length > 0) {
  const shown = overdue.slice(0, 25);
  lines.push('');
  lines.push(`Oldest ${shown.length} overdue cards:`);
  lines.push('');
  for (const row of shown) {
    lines.push(`- \`${row.id}\` (${row.issuer}): ${row.age === null ? 'never verified' : `${row.age} days`}`);
  }
  if (overdue.length > shown.length) lines.push(`- and ${overdue.length - shown.length} more`);
}

if (isOverdue) {
  lines.push('');
  lines.push('What to check:');
  lines.push('');
  lines.push('1. Is the Mac that runs the monthly agent awake, and is its `claude` login still valid? See `local/README.md`, "Troubleshooting".');
  lines.push('2. Did the last run open a pull request that was never merged?');
  lines.push('3. Run it by hand: `launchctl start com.creditcaddy.catalog-agent`, then read the newest log in `~/Library/Logs/credit-caddy-agent/`.');
}

console.log(lines.join('\n'));

if (process.env.GITHUB_OUTPUT) {
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `overdue=${isOverdue}\n`);
}
