// Barcode rules. No imports: shared by the scanner, the server actions and
// scripts/check-barcodes.mjs.

/** The GS1 check digit for everything before it. */
export function checkDigit(body: string): string {
  let sum = 0;
  for (let i = body.length - 1, w = 3; i >= 0; i--, w = 4 - w) sum += Number(body[i]) * w;
  return String((10 - (sum % 10)) % 10);
}
const checksOut = (s: string) => checkDigit(s.slice(0, -1)) === s.slice(-1);

/** UPC-E is a UPC-A with its zeros squeezed out; put them back. */
function expandUpcE(s: string): string {
  const d = s.slice(1, 7), x = d[5];
  const body = x <= "2" ? `${d.slice(0, 2)}${x}0000${d.slice(2, 5)}`
    : x === "3" ? `${d.slice(0, 3)}00000${d.slice(3, 5)}`
    : x === "4" ? `${d.slice(0, 4)}00000${d[4]}`
    : `${d.slice(0, 5)}0000${x}`;
  return s[0] + body + s[7];
}

/**
 * The one 14-digit key a barcode is stored under, or null if it isn't a valid one.
 * The same label can be read as UPC-A, as EAN-13 with a leading zero, or typed as
 * UPC-E; without this they would be three different barcodes.
 */
export function barcodeKey(raw: string, format = ""): string | null {
  let s = String(raw).replace(/[\s-]/g, "");
  if (!/^\d+$/.test(s) || ![8, 12, 13, 14].includes(s.length)) return null;
  if (s.length === 8 && !/EAN/i.test(format) && /^[01]/.test(s)) {
    const full = expandUpcE(s);
    if (checksOut(full)) s = full;
    else if (/UPC/i.test(format)) return null;
  }
  return checksOut(s) && /[1-9]/.test(s) ? s.padStart(14, "0") : null;
}

/** Spaced the way it is printed under the bars. */
export function prettyBarcode(key: string): string {
  if (key[0] !== "0") return key.replace(/^(.)(..)(.{5})(.{5})(.)$/, "$1 $2 $3 $4 $5");
  if (key.startsWith("000000")) return key.slice(6).replace(/^(.{4})/, "$1 ");
  if (key.startsWith("00")) return key.slice(2).replace(/^(.)(.{5})(.{5})(.)$/, "$1 $2 $3 $4");
  return key.slice(1).replace(/^(.)(.{6})(.{6})$/, "$1 $2 $3");
}

/** A 14-digit code with a leading 1-9 is printed on cartons, never on a bottle. */
export const isCaseCode = (key: string) => key[0] !== "0";

/**
 * Turns a stream of camera reads into single scans: two matching reads to accept,
 * then nothing more from that label until it has been out of view for `gone` ms.
 * `held` starts it off already holding a label.
 */
export function scanGate(held: string | null = null, heldAt = 0, gone = 900) {
  let cand: string | null = null, candAt = 0;
  return (key: string, now: number): boolean => {
    if (key === held && now - heldAt < gone) { heldAt = now; return false; }
    if (key === cand && now - candAt < 1000) { held = key; heldAt = now; cand = null; return true; }
    cand = key; candAt = now;
    return false;
  };
}

/** One line of the delivery being built. `cost` is what was typed, per `costPer`. */
export type Draft = { qty: number; cost: string; caseSize: number; costPer: "bottle" | "case" };

/**
 * Add a scan of `units` bottles to a delivery line. A line shows whole cases or loose
 * bottles, never both, so when a scan breaks the cases (two cases, then one bottle)
 * the line becomes loose bottles and a per-case price becomes per-bottle.
 */
export function addScan(d: Draft | undefined, units: number): Draft {
  if (!d || d.qty === 0) {
    return { qty: units, cost: d && d.caseSize === units ? d.cost : "", caseSize: units, costPer: units > 1 ? "case" : "bottle" };
  }
  const qty = d.qty + units;
  if (qty % d.caseSize === 0) return { ...d, qty };
  const n = Number(d.cost);
  const perCase = d.costPer === "case" && d.cost.trim() !== "" && Number.isFinite(n);
  return { qty, caseSize: 1, costPer: "bottle", cost: perCase ? String(Math.round((n / d.caseSize) * 100) / 100) : d.cost };
}
