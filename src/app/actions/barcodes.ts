"use server";

import { refresh } from "next/cache";
import { sql } from "@/lib/db";
import { requireOwner } from "@/lib/auth";
import { barcodeKey, prettyBarcode } from "@/lib/barcode";
import { applyLink } from "@/lib/barcode-link";
import { attempt, whole, type Result } from "./_shared";

// Every export here is reachable by direct POST, so each one re-checks auth itself.
// Staff can scan (that is only a lookup in data they already have); linking is the owner's.

/** `units` is how many bottles one scan means: 1, or the case size for a carton's code. */
export async function linkBarcode(
  raw: string, itemId: number, units: number, moveFrom: number | null = null
): Promise<Result> {
  return attempt(async () => {
    await requireOwner();
    const code = barcodeKey(String(raw));
    if (!code) throw new Error("That isn't a valid barcode number");
    const n = whole(units, "Bottles in the case");
    if (n < 1 || n > 200) throw new Error("Bottles in the case must be between 1 and 200");
    const r = await applyLink(sql, {
      code, itemId: whole(itemId, "Bottle"), units: n, moveFrom: moveFrom === null ? null : whole(moveFrom, "Bottle"),
    });
    if (r === "gone") throw new Error("That bottle is no longer in the list.");
    if (r !== "linked") throw new Error(`${prettyBarcode(code)} already opens ${r.taken}.`);
    refresh();
  });
}

export async function unlinkBarcode(code: string, itemId: number): Promise<Result> {
  return attempt(async () => {
    await requireOwner();
    await sql`delete from barcodes where code = ${String(code)} and item_id = ${whole(itemId, "Bottle")}`;
    refresh();
  });
}
