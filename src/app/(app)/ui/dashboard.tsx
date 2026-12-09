"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type CSSProperties, type ReactNode } from "react";
import { bizDayKey, cap, fmt, fmtQty, needsReorder, noAlertSet, stockAt, type Cat, type Category, type Item, type Loc, type Move, type SessionUser } from "@/lib/model";
import { setReorderIgnore } from "../../actions";
import { useAction, useSettings } from "../shell";
import { BottleSheet } from "./bottle-sheet";
import { DAY, catBarColor, dayKey, last7, locColor, sumAt, timeStr, useEscapeClose, useLocMaps } from "./shared";
import { Stocktake } from "./stock";

const Ico = ({ s = 22, children }: { s?: number; children: ReactNode }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);
const IcBottle = () => <Ico><path d="M10 2h4v4l2 2v12a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2V8l2-2V2z" /></Ico>;
const IcX = () => <Ico><circle cx="12" cy="12" r="9" /><path d="M9 9l6 6M15 9l-6 6" /></Ico>;
const IcAlert = () => <Ico><path d="M12 9v4m0 4h.01M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" /></Ico>;
const IcArrow = () => <Ico><path d="M7 17L17 7M8 7h9v9" /></Ico>;
const IcDrop = () => <Ico><path d="M12 2.69l5.66 5.66a8 8 0 1 1-11.31 0z" /></Ico>;
const IcTrash = () => <Ico><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 11v5M14 11v5" /></Ico>;

/* Half-ring split into one segment per category; the biggest is hatched. */
function CatGauge({ rows, total }: { rows: { c: string; v: number; color: string }[]; total: number }) {
  const hatch = `h${useId().replace(/:/g, "")}`;
  if (!total) return <div className="db-empty">Nothing in the storeroom.</div>;
  const cx = 200, cy = 190, r = 150, gap = 0.02;
  const pt = (a: number) => `${cx + r * Math.cos(a)},${cy + r * Math.sin(a)}`;
  let a0 = Math.PI;
  const segs = rows.map((d, i) => {
    const span = (d.v / total) * Math.PI;
    const s = a0 + (i ? gap / 2 : 0), e = a0 + span - (i < rows.length - 1 ? gap / 2 : 0);
    a0 += span;
    return { ...d, path: e > s ? `M${pt(s)} A${r},${r} 0 0 1 ${pt(e)}` : "" };
  });
  return (
    <svg viewBox="0 0 400 200" className="db-gauge" role="img"
      aria-label={`Store by category: ${rows.map((d) => `${d.c} ${fmt(d.v)}`).join(", ")}`}>
      <defs>
        <pattern id={hatch} width="11" height="11" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="11" height="11" fill={segs[0].color} fillOpacity=".22" />
          <rect width="6" height="11" fill={segs[0].color} />
        </pattern>
      </defs>
      {segs.map((d, i) => d.path && (
        <path key={d.c} d={d.path} fill="none" strokeWidth="56"
          stroke={i === 0 ? `url(#${hatch})` : d.color}><title>{`${d.c}: ${fmt(d.v)}`}</title></path>
      ))}
      <text x={cx} y={cy - 30} textAnchor="middle" className="db-g-n">{fmt(total)}</text>
      <text x={cx} y={cy - 4} textAnchor="middle" className="db-g-l">Bottles in store</text>
    </svg>
  );
}

/* Two smooth lines over the last 7 days, a dot on each peak, today's label lit. */
function Trend({ data, c1, c2 }: { data: { d: string; v1: number; v2: number }[]; c1: string; c2: string }) {
  const w = 400, px = 26, top = 18, bot = 124;
  const max = Math.max(1, ...data.flatMap((d) => [d.v1, d.v2]));
  const X = (i: number) => px + (i / Math.max(1, data.length - 1)) * (w - 2 * px);
  const Y = (v: number) => bot - (v / max) * (bot - top);
  const curve = (k: "v1" | "v2") => data.map((d, i) => {
    if (!i) return `M${X(0)},${Y(d[k])}`;
    const mx = (X(i - 1) + X(i)) / 2;
    return `C${mx},${Y(data[i - 1][k])} ${mx},${Y(d[k])} ${X(i)},${Y(d[k])}`;
  }).join(" ");
  const peak = (k: "v1" | "v2") => data.reduce((b, d, i) => (d[k] > data[b][k] ? i : b), 0);
  return (
    <svg viewBox="0 0 400 160" className="db-trend-svg" role="img" aria-label="Given out per day, last 7 days, Patio and Back">
      {[top, (top + bot) / 2, bot].map((y) => (
        <line key={y} x1={px} x2={w - px} y1={y} y2={y} stroke="rgba(255,255,255,.08)" strokeDasharray="3 5" />
      ))}
      {([["v2", c2], ["v1", c1]] as const).map(([k, c]) => (
        <g key={k}>
          <path d={curve(k)} fill="none" stroke={c} strokeWidth="3" strokeLinecap="round" />
          {data[peak(k)][k] > 0 && <circle cx={X(peak(k))} cy={Y(data[peak(k)][k])} r="5" fill={c} stroke="#0B101A" strokeWidth="2" />}
        </g>
      ))}
      {data.map((d, i) => (
        <text key={i} x={X(i)} y="152" textAnchor="middle" className={i === data.length - 1 ? "db-tx on" : "db-tx"}>{d.d}</text>
      ))}
    </svg>
  );
}

export function Dashboard({
  items, moves, now, user, cats,
}: {
  items: Item[]; moves: Move[]; now: number; user: SessionUser; cats: Category[];
}) {
  const locMaps = useLocMaps();
  const LOC_LABEL = locMaps.label;
  const { pending, run } = useAction();
  const settings = useSettings();
  const ch = settings.business_day_cutoff_hour, tz = settings.business_tz;
  const [sheetId, setSheetId] = useState<number | null>(null);
  const [panel, setPanel] = useState<PanelKey | null>(null);
  const router = useRouter();
  const [counting, setCounting] = useState(false);
  const [sideTab, setSideTab] = useState<"patio" | "back" | "movers">("patio");

  if (counting) {
    return (
      <Stocktake
        items={items} loc="patio" user={user} cats={cats}
        onClose={() => setCounting(false)}
      />
    );
  }

  const since = now - 7 * DAY;
  const storeTot = sumAt(items, "store");
  const patioTot = sumAt(items, "patio");
  const backTot = sumAt(items, "back");
  const grandTot = storeTot + patioTot + backTot;

  const nac = noAlertSet(cats);
  const reorder = items.filter((i) => needsReorder(i, nac)).sort((a, b) => a.store - a.rl - (b.store - b.rl));
  const out = reorder.filter((i) => i.store <= 0);
  const low = reorder.filter((i) => i.store > 0);
  const outOfStock = out.length;
  const give7 = moves
    .filter((m) => m.type === "give" && +new Date(m.ts) >= since)
    .reduce((a, m) => a + (m.qty ?? 0), 0);
  const waste7 = moves
    .filter((m) => m.type === "waste" && +new Date(m.ts) >= since)
    .reduce((a, m) => a + (m.qty ?? 0), 0);
  const poured7 = moves
    .filter((m) => m.type === "count" && m.loc !== "store" && +new Date(m.ts) >= since)
    .reduce((a, m) => a + Math.max(0, (m.from_val ?? 0) - (m.to_val ?? 0)), 0);

  const todayKey = bizDayKey(now, ch, tz);
  const todayMoves = moves.filter((m) => bizDayKey(+new Date(m.ts), ch, tz) === todayKey);
  const giveToday = todayMoves
    .filter((m) => m.type === "give")
    .reduce((a, m) => a + (m.qty ?? 0), 0);
  const deliveriesToday = new Set(
    todayMoves.filter((m) => m.type === "receive" && m.batch).map((m) => m.batch)
  ).size;
  const pouredToday = todayMoves
    .filter((m) => m.type === "count" && m.loc !== "store")
    .reduce((a, m) => a + Math.max(0, (m.from_val ?? 0) - (m.to_val ?? 0)), 0);
  const wasteToday = todayMoves
    .filter((m) => m.type === "waste")
    .reduce((a, m) => a + (m.qty ?? 0), 0);
  const lastCountTs = (loc: Loc) => {
    let ts = 0;
    for (const m of moves) if (m.type === "count" && m.loc === loc) {
      const t = +new Date(m.ts);
      if (t > ts) ts = t;
    }
    return ts;
  };
  const countLabel = (loc: Loc) => {
    const ts = lastCountTs(loc);
    if (!ts) return "never";
    if (bizDayKey(ts, ch, tz) !== todayKey) return "not today";
    const mins = Math.max(1, Math.round((now - ts) / 60_000));
    return mins < 60 ? `${mins}m ago` : `${Math.round(mins / 60)}h ago`;
  };

  const COUNT_LOCS = ["patio", "back", "store"] as Loc[];
  const countedLocs = COUNT_LOCS.filter((l) => countLabel(l).endsWith("ago")).length;
  const countChip = (l: Loc) => {
    const c = countLabel(l);
    return c.endsWith("ago") ? `Counted ${c}` : c === "never" ? "Never counted" : "Not counted today";
  };

  const { slugs: LOCS, short: LOC_SHORT } = locMaps;
  const when = (m: Move) => `${dayKey(+new Date(m.ts), now)} ${timeStr(+new Date(m.ts))} · ${m.user_name}`;
  const fromMoves = (pick: (m: Move) => { qty: number; line: [string, string] } | null, tone?: Entry["tone"]): Entry[] => {
    const per = new Map<number, Entry & { n: number }>();
    for (const m of moves) {
      if (+new Date(m.ts) < since) continue;
      const r = pick(m);
      if (!r || r.qty <= 0) continue;
      const e = per.get(m.item_id) ?? { key: String(m.item_id), id: m.item_id, name: m.item_name, cat: m.cat, value: "", tone, lines: [], n: 0 };
      e.n += r.qty;
      e.lines.push(r.line);
      per.set(m.item_id, e);
    }
    return [...per.values()].sort((a, b) => b.n - a.n).map((e) => ({ ...e, value: fmtQty(e.cat, e.n) }));
  };
  const stockEntry = (i: Item, tone?: Entry["tone"], withReorderAt = false): Entry => ({
    key: String(i.id), id: i.id, name: i.name, cat: i.cat, tone,
    value: fmtQty(i.cat, i.store, i.case_size),
    lines: [
      ...LOCS.map((l): [string, string] => [LOC_LABEL[l], fmtQty(i.cat, stockAt(i, l), i.case_size)]),
      ...(withReorderAt ? [["Reorder at", fmtQty(i.cat, i.rl, i.case_size)] as [string, string]] : []),
    ],
  });
  const panels: Record<PanelKey, { title: string; entries: Entry[] }> = {
    out: { title: "Out of stock", entries: out.map((i) => stockEntry(i, "red")) },
    reorder: { title: "Reorder", entries: low.map((i) => stockEntry(i, "amber", true)) },
    give: { title: "Given out · 7d", entries: fromMoves((m) => m.type === "give"
      ? { qty: m.qty ?? 0, line: [`${m.loc ? LOC_SHORT[m.loc] : "?"} · ${when(m)}`, fmtQty(m.cat, m.qty ?? 0)] } : null) },
    poured: { title: "Poured · 7d", entries: fromMoves((m) => {
      if (m.type !== "count" || m.loc === "store" || !m.loc) return null;
      const d = Math.max(0, (m.from_val ?? 0) - (m.to_val ?? 0));
      return { qty: d, line: [`${LOC_SHORT[m.loc]} · ${when(m)}`, `${fmt(m.from_val ?? 0)} → ${fmt(m.to_val ?? 0)}`] };
    }) },
    waste: { title: "Wasted · 7d", entries: fromMoves((m) => m.type === "waste"
      ? { qty: m.qty ?? 0, line: [`${m.notes || "Spill / Breakage"} · ${when(m)}`, fmtQty(m.cat, m.qty ?? 0)] } : null, "red") },
  };
  const open = panel ? panels[panel] : null;

  // Data for the category gauge
  const catRows = cats
    .map((x) => x.name)
    .map((c) => ({ c, v: items.filter((i) => i.cat === c).reduce((a, i) => a + Math.max(0, i.store), 0) }))
    .filter((d) => d.v > 0)
    .sort((a, b) => b.v - a.v);
  const catTotal = catRows.reduce((a, d) => a + d.v, 0);

  // 7-day trend data for the line chart
  const s7 = last7(now, settings);
  const trendData = s7.map((d) => {
    const key = bizDayKey(d.getTime(), ch, tz);
    let patio = 0, back = 0;
    for (const m of moves) {
      if (m.type !== "give") continue;
      if (bizDayKey(new Date(m.ts).getTime(), ch, tz) !== key) continue;
      if (m.loc === "patio") patio += m.qty ?? 0;
      else if (m.loc === "back") back += m.qty ?? 0;
    }
    return {
      d: d.toLocaleDateString("en-US", { weekday: "short" }).slice(0, 2),
      v1: patio, v2: back,
    };
  });

  // Wastage data
  const wasteMoves = moves.filter((m) => m.type === "waste" && +new Date(m.ts) >= since);
  const totalWaste = wasteMoves.reduce((a, m) => a + (m.qty ?? 0), 0);
  const byReason = new Map<string, number>();
  for (const m of wasteMoves) {
    const r = m.notes || "Spill / Breakage";
    byReason.set(r, (byReason.get(r) ?? 0) + (m.qty ?? 0));
  }
  const topReasons = [...byReason.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4);

  // Bar / top movers data for tabbed card
  const barData = (bar: Loc) => {
    const evs = moves.filter((m) => m.type === "give" && m.loc === bar && +new Date(m.ts) >= since);
    const total = evs.reduce((a, m) => a + (m.qty ?? 0), 0);
    const per = new Map<string, { qty: number; cat: Cat }>();
    for (const m of evs) {
      const prev = per.get(m.item_name);
      per.set(m.item_name, { qty: (prev?.qty ?? 0) + (m.qty ?? 0), cat: m.cat });
    }
    const top = [...per.entries()].sort((a, b) => b[1].qty - a[1].qty).slice(0, 5);
    const mx = top.length ? top[0][1].qty : 1;
    return { top, max: mx, wells: [["On hand now", fmt(sumAt(items, bar))], ["Pulled · 7d", fmt(total)]] as [string, string][] };
  };
  const moversData = () => {
    const per = new Map<string, { qty: number; cat: Cat }>();
    for (const m of moves) {
      if (m.type !== "give" || +new Date(m.ts) < since) continue;
      const prev = per.get(m.item_name);
      per.set(m.item_name, { qty: (prev?.qty ?? 0) + (m.qty ?? 0), cat: m.cat });
    }
    const top = [...per.entries()].sort((a, b) => b[1].qty - a[1].qty).slice(0, 5);
    const mx = top.length ? top[0][1].qty : 1;
    return { top, max: mx, wells: [["Pulled · 7d", fmt(give7)], ["Bottles moved", String(per.size)]] as [string, string][] };
  };

  const curBar = sideTab === "movers" ? moversData() : barData(sideTab);


  const gaugeRows = catRows.map((d) => ({ ...d, color: catBarColor(d.c, cats) }));
  const isOwner = user.role === "owner";
  const allCounted = countedLocs === COUNT_LOCS.length;
  const tabTitle = sideTab === "movers" ? "Top movers" : LOC_LABEL[sideTab] ?? cap(sideTab);
  const tabColor = sideTab === "movers" ? "var(--neon)" : locColor(sideTab);

  return (
    <>
      <div className="db-head">
        <h1 className="db-title">Dashboard</h1>
        <div className="db-date">{new Date(now).toLocaleDateString("en-US", { weekday: "long", month: "short", day: "numeric" })}</div>
      </div>

      <div className="db-grid">
        {/* ── left column ── */}
        <div className="db-col">
          <div className="db-kpis">
            <button className="db-card db-tint db-kpi db-kpi--wide" onClick={() => router.push("/stock")}>
              <span className="db-ic"><IcBottle /></span>
              <span className="db-kpi-body">
                <span className="db-kpi-l">Total bottles</span>
                <span className="db-kpi-v">{fmt(grandTot)}</span>
                <span className="db-kpi-c">{LOCS.map((l) => `${LOC_SHORT[l]} ${fmt(sumAt(items, l))}`).join(" · ")}</span>
              </span>
              <i className="db-bar-cap" />
            </button>
            <button className="db-card db-tint db-tint--red db-kpi" onClick={() => setPanel("out")}>
              <span className="db-ic"><IcX /></span>
              <span className="db-kpi-body">
                <span className="db-kpi-l">Out of stock</span>
                <span className="db-kpi-v">{outOfStock}</span>
                <span className="db-kpi-c">Tap to see bottles</span>
              </span>
              <i className="db-bar-cap" />
            </button>
            <button className="db-card db-tint db-tint--amber db-kpi" onClick={() => setPanel("reorder")}>
              <span className="db-ic"><IcAlert /></span>
              <span className="db-kpi-body">
                <span className="db-kpi-l">Reorder</span>
                <span className="db-kpi-v">{low.length}</span>
                <span className="db-kpi-c">Under reorder level</span>
              </span>
              <i className="db-bar-cap" />
            </button>
          </div>

          <div className="db-card db-cat">
            <div className="db-h">
              <div className="db-h-t">Store by category</div>
              <span className="db-chip">{fmt(catTotal)} bottles</span>
            </div>
            <CatGauge rows={gaugeRows} total={catTotal} />
            <div className="db-legend">
              {gaugeRows.map((d) => (
                <div className="db-lg" key={d.c} style={{ "--c": d.color } as CSSProperties}>
                  <i /><span>{cap(d.c)}</span><b>{d.c === "BEER" ? fmtQty(d.c, d.v) : fmt(d.v)}</b>
                </div>
              ))}
            </div>
          </div>

          <div className="db-card db-reorder">
            <div className="db-h">
              <div className="db-h-t">Reorder</div>
              <span className="db-chip db-chip--amber">{low.length} bottles</span>
            </div>
            {!low.length ? <div className="db-empty">Nothing to reorder.</div> : (
              <div className="db-rows">
                {low.slice(0, 5).map((i) => (
                  <button className="db-row db-row--r" key={i.id} onClick={() => setSheetId(i.id)}>
                    <span className="db-row-n">{i.name}</span>
                    <span className="db-track"><span className="db-fill" style={{ width: `${Math.min(100, Math.max(6, i.rl > 0 ? (i.store / i.rl) * 100 : 6))}%`, "--c": "var(--db-amber)" } as CSSProperties} /></span>
                    <span className="db-row-q">{fmt(i.store)} / {fmt(i.rl)}</span>
                  </button>
                ))}
              </div>
            )}
            {!!low.length && <div className="db-note">In store / reorder at</div>}
          </div>
        </div>

        {/* ── middle column ── */}
        <div className="db-col">
          <div className="db-pills">
            <button className="db-card db-pill db-pill--on" onClick={() => setPanel("give")}>
              <span className="db-pill-ic db-pill-ic--blue"><IcArrow /></span>
              <span className="db-pill-body">
                <span className="db-pill-top">Given out · 7d <em className="db-chip">+{fmt(giveToday)} today</em></span>
                <span className="db-pill-v">{fmt(give7)}</span>
              </span>
            </button>
            <button className="db-card db-pill" onClick={() => setPanel("poured")}>
              <span className="db-pill-ic db-pill-ic--white"><IcDrop /></span>
              <span className="db-pill-body">
                <span className="db-pill-top">Poured · 7d <em className="db-chip">+{fmt(pouredToday)} today</em></span>
                <span className="db-pill-v">{fmt(poured7)}</span>
              </span>
            </button>
            <button className="db-card db-pill" onClick={() => setPanel("waste")}>
              <span className="db-pill-ic db-pill-ic--red"><IcTrash /></span>
              <span className="db-pill-body">
                <span className="db-pill-top">Wasted · 7d <em className="db-chip db-chip--red">+{fmt(wasteToday)} today</em></span>
                <span className="db-pill-v">{fmt(waste7)}</span>
              </span>
            </button>
          </div>

          <div className="db-tabbed">
            <div className="db-tabs" role="tablist">
              {(["patio", "back", "movers"] as const).map((t) => (
                <button key={t} role="tab" aria-selected={sideTab === t} className={sideTab === t ? "db-tab db-tab--on" : "db-tab"} onClick={() => setSideTab(t)}>
                  {t === "movers" ? "Top movers" : LOC_LABEL[t] ?? cap(t)}
                </button>
              ))}
            </div>
            <div className="db-card" role="tabpanel">
              <div className="db-h">
                <div className="db-h-t db-h-t--dot" style={{ "--c": tabColor } as CSSProperties}><i className="db-dot" />{tabTitle}</div>
                <span className="db-chip">{sideTab === "movers" ? "Last 7 days" : countChip(sideTab)}</span>
              </div>
              <div className="db-wells">
                {curBar.wells.map(([l, v], n) => (
                  <div className="db-well" key={l}>
                    <div className="db-well-l">{l}</div>
                    <div className={n ? "db-well-v db-well-v--blue" : "db-well-v"}>{v}</div>
                  </div>
                ))}
              </div>
              {!curBar.top.length ? <div className="db-empty">Nothing pulled this week.</div> : (
                <div className="db-rows">
                  {curBar.top.map(([nm, { qty: qy, cat }]) => (
                    <div className="db-row" key={nm}>
                      <span className="db-row-n">{nm}</span>
                      <span className="db-track"><span className="db-fill" style={{ width: `${Math.max(8, (qy / curBar.max) * 100)}%`, "--c": tabColor } as CSSProperties} /></span>
                      <span className="db-row-q">{fmtQty(cat, qy)}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="db-card db-waste">
            <div className="db-h">
              <div className="db-h-t">Wastage &amp; spills · 7d</div>
              <span className={`db-chip${totalWaste > 0 ? " db-chip--red" : ""}`}>{fmt(totalWaste)} bottles</span>
            </div>
            {!wasteMoves.length ? <div className="db-empty">No wastage this week.</div> : topReasons.map(([r, q]) => (
              <div className="db-wrow" key={r}><span>{r}</span><b>{fmt(q)}</b></div>
            ))}
          </div>
        </div>

        {/* ── right column ── */}
        <div className="db-col">
          <div className="db-card db-today">
            <div className="db-today-top">
              <div className="db-ring">
                <svg viewBox="0 0 110 110" aria-hidden="true">
                  <circle cx="55" cy="55" r="46" fill="none" stroke="#161D2B" strokeWidth="9" />
                  <circle cx="55" cy="55" r="46" fill="none" stroke="var(--neon)" strokeWidth="9" strokeLinecap="round"
                    strokeDasharray={2 * Math.PI * 46} strokeDashoffset={2 * Math.PI * 46 * (1 - countedLocs / COUNT_LOCS.length)}
                    transform="rotate(-90 55 55)" />
                </svg>
                <div className="db-ring-c" role="img" aria-label={`${countedLocs} of ${COUNT_LOCS.length} locations counted today`}>
                  <span className="db-ring-n">{countedLocs}/{COUNT_LOCS.length}</span>
                  <span className="db-ring-s">counted</span>
                </div>
              </div>
              <div>
                <div className="db-today-t">Today</div>
                <div className="db-today-s">Last count per location</div>
              </div>
            </div>
            <div className="db-locs">
              {COUNT_LOCS.map((l) => {
                const lbl = countLabel(l), done = lbl.endsWith("ago");
                return (
                  <div className={done ? "db-loc" : "db-loc db-loc--warn"} key={l} style={{ "--c": done ? locColor(l) : "var(--db-amber)" } as CSSProperties}>
                    <i className="db-dot" /><b>{LOC_LABEL[l] ?? cap(l)}</b><em>{lbl}</em>
                  </div>
                );
              })}
            </div>
            {isOwner && (
              <button className="db-cta" onClick={() => setCounting(true)}>{allCounted ? "Re-count" : "Count today"} →</button>
            )}
          </div>

          <div className="db-minis">
            <div className="db-card db-tint db-mini">
              <span className="db-ic"><IcArrow /></span>
              <span className="db-kpi-l">Given out today</span>
              <span className="db-kpi-v">{fmt(giveToday)}</span>
              <i className="db-bar-cap" />
            </div>
            <div className="db-card db-tint db-tint--red db-mini">
              <span className="db-ic"><IcTrash /></span>
              <span className="db-kpi-l">Wasted today</span>
              <span className="db-kpi-v">{fmt(wasteToday)}</span>
              <i className="db-bar-cap" />
            </div>
          </div>

          <div className="db-card db-trend">
            <div className="db-h"><div className="db-h-t">Given out · last 7 days</div></div>
            <div className="db-chart-leg">
              <span style={{ "--c": locColor("patio") } as CSSProperties}><i />{LOC_LABEL.patio ?? "Patio"}</span>
              <span style={{ "--c": locColor("back") } as CSSProperties}><i />{LOC_LABEL.back ?? "Back"}</span>
            </div>
            <Trend data={trendData} c1={locColor("patio")} c2={locColor("back")} />
          </div>

          <div className="db-card db-foot">
            <div>
              <div className="db-foot-l"><i className="db-dot" style={{ "--c": "var(--neon)" } as CSSProperties} />Deliveries today</div>
              <div className="db-foot-v">{deliveriesToday}</div>
            </div>
            <div>
              <div className="db-foot-l"><i className="db-dot" style={{ "--c": "var(--db-amber)" } as CSSProperties} />Poured today</div>
              <div className="db-foot-v">{fmt(pouredToday)}</div>
            </div>
          </div>
        </div>
      </div>

      {open && (
        <TileList title={open.title} entries={open.entries} pending={pending}
          onClose={() => setPanel(null)}
          onPick={(id) => { setPanel(null); setSheetId(id); }}
          ignore={user.role === "owner" && panel === "reorder"
            ? (e) => run(() => setReorderIgnore(e.id, true), `${e.name} won't raise reorder alerts anymore`)
            : undefined} />
      )}

      <BottleSheet items={items} moves={moves} id={sheetId} user={user}
        onClose={() => setSheetId(null)} />
    </>
  );
}

type Entry = {
  key: string; id: number; name: string; cat: Cat; value: string;
  tone?: "red" | "amber" | "green"; lines: [string, string][];
};
type PanelKey = "out" | "reorder" | "give" | "poured" | "waste";

function TileList({
  title, entries, onPick, onClose, ignore, pending,
}: {
  title: string; entries: Entry[]; onPick: (id: number) => void; onClose: () => void;
  ignore?: (e: Entry) => void; pending: boolean;
}) {
  useEscapeClose(onClose);
  return (
    <>
      <div className="scrim show" onClick={onClose} />
      <div className="sheet show">
        <div className="sheet-in">
          <div className="grab" />
          <button className="sheet-close" aria-label="Close" onClick={onClose}>×</button>
          <div className="sname">{title} <span className="badge">{entries.length}</span></div>
          <div style={{ marginTop: 12 }}>
            {!entries.length && <div className="empty" style={{ padding: 18 }}>Nothing here.</div>}
            {entries.map((e) => (
              <details className="inv" key={e.key}>
                <summary>
                  <span className="ino" style={{ flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{e.name}</span>
                  <span className="incount" style={e.tone ? { color: `var(--${e.tone})` } : undefined}>{e.value}</span>
                </summary>
                <div className="inbody">
                  <div className="inlines">
                    {e.lines.map(([k, v], i) => (
                      <div className="itile" key={i}>
                        <span className="itname"><span className="c">{k}</span></span>
                        <span className="itq" style={{ color: "var(--txt)", background: "none" }}>{v}</span>
                      </div>
                    ))}
                  </div>
                  <div className="inby">
                    <span>{cap(e.cat)}</span>
                    <span style={{ display: "flex", gap: 8 }}>
                      {ignore && (
                        <button className="inedit" disabled={pending} onClick={() => ignore(e)}>Stop alerts</button>
                      )}
                      <button className="inedit" onClick={() => onPick(e.id)}>Open bottle</button>
                    </span>
                  </div>
                </div>
              </details>
            ))}
          </div>
        </div>
      </div>
    </>
  );
}
