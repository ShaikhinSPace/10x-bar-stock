// Fills the dev database with realistic dummy data:
//   - 2 users (owner + staff)
//   - Random stock levels across all 3 locations
//   - ~200 moves over the last 14 days (gives, receives, counts, wastes, transfers)
//   - 5 deliveries with invoices
//
// Usage:  node --env-file=.env.local scripts/seed-dummy.mjs
//
// Safe to re-run: wipes moves first, resets stock to fresh random levels.
// Does NOT touch items or categories — run setup.mjs first if the DB is empty.

import { neon } from "@neondatabase/serverless";
import { hashPassword } from "./hash.mjs";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL not set — is .env.local there?");
  process.exit(1);
}
const sql = neon(process.env.DATABASE_URL);

const rand = (lo, hi) => Math.floor(Math.random() * (hi - lo + 1)) + lo;
const pick = (arr) => arr[rand(0, arr.length - 1)];
const roundQ = (n) => Math.round(n * 4) / 4; // quarter-bottle precision

// --- Users ---
const users = [
  { username: "demo", password: "demo1234", name: "Demo Owner", role: "owner" },
  { username: "staff1", password: "staff1234", name: "Alex Bartender", role: "staff" },
];
for (const u of users) {
  const existing = await sql`select id from users where username = ${u.username}`;
  if (existing.length) {
    console.log(`user "${u.username}" exists — left alone`);
  } else {
    await sql`insert into users (username, name, password_hash, role)
              values (${u.username}, ${u.name}, ${hashPassword(u.password)}, ${u.role})`;
    console.log(`created ${u.role} "${u.username}" (pw: ${u.password})`);
  }
}
const userRows = await sql`select id, name, role from users where active order by id`;
const ownerUser = userRows.find((u) => u.role === "owner") ?? userRows[0];
const staffUser = userRows.find((u) => u.role === "staff") ?? userRows[0];

// --- Items ---
const items = await sql`select id, name, cat, case_size from items where not archived order by id`;
if (!items.length) {
  console.error("No items — run setup.mjs first.");
  process.exit(1);
}

// Wipe existing moves so we get a clean slate
await sql`delete from moves`;
console.log("cleared moves");

// --- Set random stock levels ---
const LOCS = ["store", "patio", "back"];
for (const it of items) {
  const isBeer = it.case_size > 1;
  // Store: whole bottles. Beer in multiples of case_size, spirits 0–12.
  const store = isBeer ? rand(0, 8) * it.case_size : rand(0, 12);
  // Bars: spirits get fractional levels, beer gets 0–6 whole
  const patio = isBeer ? rand(0, 6) : roundQ(Math.random() * 3);
  const back = isBeer ? rand(0, 6) : roundQ(Math.random() * 3);
  const patioLevels = !isBeer && patio > 0
    ? Array.from({ length: Math.ceil(patio) }, (_, i) =>
        i < Math.floor(patio) ? 1 : roundQ(patio - Math.floor(patio)) || 0.25
      ).filter((v) => v > 0)
    : [];
  const backLevels = !isBeer && back > 0
    ? Array.from({ length: Math.ceil(back) }, (_, i) =>
        i < Math.floor(back) ? 1 : roundQ(back - Math.floor(back)) || 0.25
      ).filter((v) => v > 0)
    : [];
  await sql`update items set store = ${store}, patio = ${patio}, back = ${back},
            patio_levels = ${patioLevels}, back_levels = ${backLevels}
            where id = ${it.id}`;
}
console.log(`set random stock levels on ${items.length} items`);

// --- Generate moves over 14 days ---
const NOW = Date.now();
const DAY = 86_400_000;
const moves = [];

function ts(daysAgo, hourRange = [10, 23]) {
  const base = NOW - daysAgo * DAY;
  const h = rand(hourRange[0], hourRange[1]);
  const m = rand(0, 59);
  return new Date(base + (h - 12) * 3_600_000 + m * 60_000).toISOString();
}

// Gives (staff giving bottles to the bar from store)
for (let d = 0; d < 14; d++) {
  const count = rand(3, 8);
  for (let i = 0; i < count; i++) {
    const it = pick(items);
    const qty = it.case_size > 1 ? rand(1, 2) * it.case_size : rand(1, 3);
    const loc = pick(["patio", "back"]);
    const user = pick([ownerUser, staffUser]);
    moves.push({
      ts: ts(d), type: "give", item_id: it.id, item_name: it.name, cat: it.cat,
      qty, loc, user_id: user.id, user_name: user.name,
    });
  }
}

// Wastes
for (let d = 0; d < 14; d++) {
  const count = rand(0, 3);
  for (let i = 0; i < count; i++) {
    const it = pick(items.filter((x) => x.case_size <= 1));
    if (!it) continue;
    const qty = roundQ(0.25 + Math.random() * 0.75);
    const loc = pick(["patio", "back"]);
    const reasons = ["Spill / Breakage", "Expired / Spoiled", "Staff Comp / Promo", "Overpour"];
    moves.push({
      ts: ts(d), type: "waste", item_id: it.id, item_name: it.name, cat: it.cat,
      qty, loc, user_id: staffUser.id, user_name: staffUser.name,
      notes: pick(reasons),
    });
  }
}

// Transfers (store → bar)
for (let d = 0; d < 14; d++) {
  const count = rand(1, 3);
  for (let i = 0; i < count; i++) {
    const it = pick(items);
    const qty = it.case_size > 1 ? it.case_size : rand(1, 2);
    const fromLoc = "store";
    const toLoc = pick(["patio", "back"]);
    moves.push({
      ts: ts(d), type: "transfer", item_id: it.id, item_name: it.name, cat: it.cat,
      qty, loc: fromLoc, to_loc: toLoc,
      user_id: staffUser.id, user_name: staffUser.name,
    });
  }
}

// Counts (owner doing stocktakes, a few per week)
for (const d of [0, 2, 5, 7, 10, 13]) {
  const counted = items.filter(() => Math.random() < 0.15);
  for (const it of counted) {
    const loc = pick(LOCS);
    const isBeer = it.case_size > 1;
    const from_val = isBeer ? rand(0, 6) * it.case_size : roundQ(Math.random() * 4);
    const diff = isBeer ? rand(-it.case_size, it.case_size) : roundQ((Math.random() - 0.5) * 2);
    const to_val = Math.max(0, isBeer ? from_val + diff : roundQ(from_val + diff));
    moves.push({
      ts: ts(d, [9, 11]), type: "count", item_id: it.id, item_name: it.name, cat: it.cat,
      loc, from_val, to_val,
      user_id: ownerUser.id, user_name: ownerUser.name,
    });
  }
}

// Deliveries (5 over the 2 weeks)
const suppliers = ["Southern Glazer's", "Republic National", "Breakthru Beverage", "RNDC", "Ben E. Keith"];
for (let di = 0; di < 5; di++) {
  const d = rand(1, 13);
  const batch = `DEL-${Date.now()}-${di}`;
  const invoice = `INV-${rand(10000, 99999)}`;
  const supplier = suppliers[di];
  const lineCount = rand(4, 12);
  const lineItems = [];
  for (let li = 0; li < lineCount; li++) lineItems.push(pick(items));
  // Dedupe
  const seen = new Set();
  for (const it of lineItems) {
    if (seen.has(it.id)) continue;
    seen.add(it.id);
    const isBeer = it.case_size > 1;
    const qty = isBeer ? rand(1, 4) * it.case_size : rand(1, 6);
    const cost = isBeer ? +(rand(18, 32) + Math.random()).toFixed(2) / it.case_size
      : +(rand(8, 45) + Math.random()).toFixed(2);
    moves.push({
      ts: ts(d, [8, 14]), type: "receive", item_id: it.id, item_name: it.name, cat: it.cat,
      qty, loc: "store",
      user_id: ownerUser.id, user_name: ownerUser.name,
      batch, invoice, supplier,
      cost: +cost.toFixed(2),
      line_case_size: isBeer ? it.case_size : null,
      delivery_date: new Date(NOW - d * DAY).toISOString().slice(0, 10),
    });
  }
}

// Insert all moves
let inserted = 0;
for (const m of moves) {
  await sql`insert into moves (ts, type, item_id, item_name, cat, qty, loc, to_loc,
            from_val, to_val, user_id, user_name, batch, invoice, supplier, notes, cost,
            line_case_size, delivery_date)
            values (${m.ts}, ${m.type}, ${m.item_id}, ${m.item_name}, ${m.cat},
                    ${m.qty ?? null}, ${m.loc ?? null}, ${m.to_loc ?? null},
                    ${m.from_val ?? null}, ${m.to_val ?? null},
                    ${m.user_id ?? null}, ${m.user_name},
                    ${m.batch ?? null}, ${m.invoice ?? null}, ${m.supplier ?? null},
                    ${m.notes ?? null}, ${m.cost ?? null},
                    ${m.line_case_size ?? null}, ${m.delivery_date ?? null})`;
  inserted++;
}

console.log(`inserted ${inserted} moves (gives, wastes, transfers, counts, deliveries)`);
console.log(`\nDone. Login as demo/demo1234 (owner) or staff1/staff1234 (staff).`);
