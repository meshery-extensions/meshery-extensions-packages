#!/usr/bin/env node
// Usage: summarize-allure-failures.js <allure-results-dir> [max-bytes]
// Prints a markdown list of failed/broken tests (spec, title, first error
// line) read from Allure *-result.json files. Output is capped on a line
// boundary and says how many were omitted, because a PR comment is
// size-limited and a silently shortened list reads as complete.
const fs = require('fs');
const path = require('path');

const dir = process.argv[2];
const maxBytes = Number(process.argv[3] || 4000);
if (!dir || !fs.existsSync(dir)) {
  console.error(`allure results dir not found: ${dir}`);
  process.exit(1);
}

const failures = [];
for (const f of fs.readdirSync(dir)) {
  if (!f.endsWith('-result.json')) continue;
  let r;
  try {
    r = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  } catch (e) {
    console.error(`skipping unreadable ${f}: ${e.message}`);
    continue;
  }
  if (r.status !== 'failed' && r.status !== 'broken') continue;
  const label = (n) => (r.labels || []).find((l) => l.name === n)?.value;
  const message = String((r.statusDetails && r.statusDetails.message) || '')
    .replace(/\u001b\[[0-9;]*m/g, '')
    .split('\n')
    .find((l) => l.trim()) || '(no message)';
  failures.push({
    spec: label('package') || '(unknown spec)',
    name: r.name || r.fullName || f,
    message: message.trim().slice(0, 200),
  });
}

failures.sort((a, b) => a.spec.localeCompare(b.spec) || a.name.localeCompare(b.name));
const esc = (s) => s.replace(/\|/g, '\\|').replace(/`/g, "'");
const lines = failures.map((x) => `- \`${esc(x.spec)}\`: ${esc(x.name)} - ${esc(x.message)}`);

const out = [];
let bytes = 0;
for (const l of lines) {
  const b = Buffer.byteLength(l) + 1;
  if (bytes + b > maxBytes) break;
  out.push(l);
  bytes += b;
}
console.log(`**${failures.length} failed test(s)**`);
console.log(out.join('\n'));
if (out.length < lines.length) {
  console.log(`\n_Showing ${out.length} of ${lines.length}; the rest are in the linked report._`);
}
