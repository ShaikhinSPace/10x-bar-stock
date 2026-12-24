// Kept out of db.ts (and so free of "server-only") so scripts/check-barcodes.mjs runs
// the same statement the action does.

type Sql = (strings: TemplateStringsArray, ...vals: unknown[]) => Promise<Record<string, unknown>[]>;

/**
 * Point a barcode at a bottle, in one statement so two phones can't both win.
 *
 * A barcode already on another live bottle is only taken when the caller names that
 * bottle in `moveFrom`, i.e. the owner was shown it and chose to move it. One left
 * behind on a removed bottle is free to reuse.
 */
export async function applyLink(
  sql: Sql, { code, itemId, units, moveFrom }: { code: string; itemId: number; units: number; moveFrom: number | null }
): Promise<"linked" | { taken: string } | "gone"> {
  const rows = await sql`
    insert into barcodes (code, item_id, units)
    select ${code}, id, ${units}::int from items where id = ${itemId} and not archived
    on conflict (code) do update set item_id = excluded.item_id, units = excluded.units
    where barcodes.item_id = excluded.item_id
       or barcodes.item_id = ${moveFrom}::int
       or exists (select 1 from items o where o.id = barcodes.item_id and o.archived)
    returning code`;
  if (rows.length) return "linked";
  const [owner] = await sql`
    select i.name from barcodes b join items i on i.id = b.item_id
    where b.code = ${code} and b.item_id <> ${itemId} and not i.archived`;
  return owner ? { taken: owner.name as string } : "gone";
}
