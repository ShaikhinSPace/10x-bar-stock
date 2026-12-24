// Proves one label is always one barcode, a held bottle counts once, delivery lines add
// up, and a barcode can't end up on two bottles.
//
//   node --env-file=.env.local --experimental-strip-types scripts/check-barcodes.mjs

import assert from "node:assert/strict";
import { neon } from "@neondatabase/serverless";
import { addScan, barcodeKey, checkDigit, scanGate } from "../src/lib/barcode.ts";
import { applyLink } from "../src/lib/barcode-link.ts";

// --- one label, one key ---
assert.equal(barcodeKey("036000291452"), barcodeKey("0036000291452"), "UPC-A and EAN-13 agree");
assert.equal(barcodeKey("04252614", "UPCE"), barcodeKey("042100005264"), "UPC-E and UPC-A agree");
assert.equal(barcodeKey("4006381333931"), "04006381333931");
assert.equal(barcodeKey("73513537"), "00000073513537");
for (const bad of ["036000291453", "00000000", "12ab", "", "123"]) assert.equal(barcodeKey(bad), null, bad);

// --- a label held in view counts once, lifted and shown again counts twice ---
const gate = scanGate();
let n = 0;
for (let t = 0; t < 5000; t += 100) n += gate("x", t);
assert.equal(n, 1);
for (let t = 7000; t < 7500; t += 100) n += gate("x", t);
assert.equal(n, 2);

// --- delivery lines ---
let d = addScan(addScan(undefined, 24), 24);
assert.deepEqual([d.qty, d.caseSize, d.costPer], [48, 24, "case"]);
d = addScan({ ...d, cost: "36" }, 1);
assert.deepEqual(d, { qty: 49, caseSize: 1, costPer: "bottle", cost: "1.5" }, "a loose bottle turns cases into bottles");
assert.equal(addScan(d, 24).qty, 73);
assert.equal(addScan(addScan(undefined, 1), 1).qty, 2);
assert.equal(addScan(d, -1).qty, 48, "undoing a scan takes it back off");

// --- the database: one barcode, one bottle ---
const sql = neon(process.env.DATABASE_URL);
const TAG = `__barcode_${Date.now()}__`;
const body = `299${String(Date.now()).slice(-9)}`; // 2xx = in-house numbers, never a real product
const code = barcodeKey(body + checkDigit(body));
try {
  const [a, b] = await sql`insert into items (name, cat) values (${TAG + "a"}, 'GIN'), (${TAG + "b"}, 'GIN') returning id`;
  const at = async () => (await sql`select item_id, units from barcodes where code = ${code}`)[0];
  const link = (itemId, units = 1, moveFrom = null) => applyLink(sql, { code, itemId, units, moveFrom });

  const race = await Promise.all([link(a.id), link(b.id)]);
  assert.equal(race.filter((r) => r === "linked").length, 1, "two phones linking at once: one wins");
  await sql`delete from barcodes where code = ${code}`;

  assert.equal(await link(a.id), "linked");
  assert.deepEqual(await link(b.id), { taken: TAG + "a" }, "taken barcode names its bottle");
  assert.equal((await at()).item_id, a.id, "and stays where it was");
  assert.equal(await link(a.id, 24), "linked");
  assert.equal((await at()).units, 24, "relinking to the same bottle updates the case size");
  assert.equal(await link(b.id, 1, a.id), "linked", "an explicit move works");
  assert.equal((await at()).item_id, b.id);
  await sql`update items set archived = true where id = ${b.id}`;
  assert.equal(await link(b.id), "gone", "can't link to a removed bottle");
  assert.equal(await link(a.id), "linked", "a removed bottle's barcode can be reused");
  await assert.rejects(() => sql`insert into barcodes (code, item_id) values ('123', ${a.id})`, /check constraint/);
  console.log("barcodes ok");
} finally {
  await sql`delete from items where name like ${TAG + "%"}`;
}
