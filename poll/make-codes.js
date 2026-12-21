#!/usr/bin/env node
// Makes one private ballot code per member for a poll.
//   node poll/make-codes.js <poll-id> [count=12]
// Prints the codes (hand one to each member, then throw the list away) and the SQL INSERT of
// their hashes to paste into the Supabase SQL editor. Nothing is written to disk, and the
// codes themselves never go in the database or the repo.
const crypto = require('crypto');

const pollId = process.argv[2];
const count = parseInt(process.argv[3] || '12', 10);
if (!pollId || !/^[a-z0-9-]+$/.test(pollId) || !(count > 0)) {
  console.error('Usage: node poll/make-codes.js <poll-id> [count]');
  process.exit(1);
}

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no 0/O, 1/I/L
const randomGroup = n => Array.from({ length: n }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
// Same normalisation as _code_hash() in schema.sql: letters and digits only, upper case.
const hash = code => crypto.createHash('sha256').update(code.replace(/[^A-Za-z0-9]/g, '').toUpperCase()).digest('hex');

const codes = new Set();
while (codes.size < count) codes.add(`${randomGroup(4)}-${randomGroup(4)}`);

console.log(`Ballot codes for ${pollId} (one per member):\n`);
[...codes].forEach((c, i) => console.log(`  ${String(i + 1).padStart(2)}. ${c}    poll.html#code=${c}`));
console.log('\nSQL for Supabase:\n');
console.log(`insert into ballot_codes (poll_id, code_hash) values\n` +
  [...codes].map(c => `  ('${pollId}', '${hash(c)}')`).join(',\n') + '\non conflict do nothing;');
