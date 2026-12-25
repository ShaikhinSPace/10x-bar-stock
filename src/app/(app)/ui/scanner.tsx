"use client";

import { useEffect, useEffectEvent, useId, useMemo, useRef, useState } from "react";
import { barcodeKey, isCaseCode, prettyBarcode } from "@/lib/barcode";
import type { Barcode, Item, SessionUser } from "@/lib/model";
import { linkBarcode, unlinkBarcode } from "../../actions";
import { useAction } from "../shell";
import { decode, openCamera, type Camera } from "./camera";
import { Modal } from "./shared";

export const ScanIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M8 9v6M12 9v6M16 9v6" />
  </svg>
);

const unitsLabel = (n: number) => (n === 1 ? "1 bottle" : `Case of ${n}`);
const countLabel = (n: number) => (n ? `${n} barcode${n === 1 ? "" : "s"}` : "No barcode yet");

type Step =
  | { at: "scan" }
  /** A barcode nobody has linked: which bottle is it? */
  | { at: "pick"; code: string }
  /** Bottle or case? `from` is the bottle it is being moved off. */
  | { at: "units"; code: string; item: Item; from?: Item; was?: Barcode }
  /** Told something, nothing to choose except, for the owner, moving it. */
  | { at: "note"; title: string; text: string; move?: { code: string; from: Item; was: Barcode } };

const SCAN: Step = { at: "scan" };

/**
 * The camera scanner. With `linkTo` it adds barcodes to that one bottle; without, it finds
 * the bottle a barcode opens. `keepGoing` is the heading for
 * scanning many: it stays open after each find. `onFound` can return why it refused one;
 * `onUnfound` takes a find back when the link behind it is undone.
 */
export function Scanner({ items, user, linkTo, keepGoing, onFound, onUnfound, onClose }: {
  items: Item[]; user: SessionUser; linkTo?: Item; keepGoing?: string;
  onFound: (item: Item, units: number) => string | void; onUnfound?: (item: Item, units: number) => void;
  onClose: () => void;
}) {
  const { pending, run } = useAction();
  const titleId = useId();
  const video = useRef<HTMLVideoElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const camera = useRef<Camera | null>(null);
  const sound = useRef<AudioContext | null>(null);
  const [step, setStep] = useState<Step>(SCAN);
  const [last, setLast] = useState<{ item: Item; units: number } | null>(null);
  const [attemptNo, setAttemptNo] = useState(0);
  const [cam, setCam] = useState<{ on: boolean; msg: string; torch?: boolean; zoom?: boolean }>(
    { on: false, msg: "Starting the camera…" });
  const [lit, setLit] = useState({ torch: false, zoom: false });
  const [hint, setHint] = useState("");
  const [flash, setFlash] = useState(false);

  const byCode = useMemo(() => new Map(items.flatMap((item) =>
    item.barcodes.map((b) => [b.code, { item, barcode: b }] as const))), [items]);

  function signal(ok: boolean) {
    setFlash(ok);
    navigator.vibrate?.(ok ? 60 : [40, 60, 40]);
    const a = sound.current;
    if (a?.state !== "running") return;
    const o = a.createOscillator(), g = a.createGain();
    o.frequency.value = ok ? 1150 : 420; g.gain.value = 0.07;
    o.connect(g).connect(a.destination); o.start(); o.stop(a.currentTime + 0.09);
  }

  function found(item: Item, units: number): boolean {
    const refused = onFound(item, units);
    if (refused) {
      setStep({ at: "note", title: `${item.name} not added`, text: refused });
      return false;
    }
    setLast({ item, units });
    setStep(SCAN);
    if (keepGoing) setHint("Added. Show the next one");
    return true;
  }

  /** Every route in (camera, photo, typed number) ends here. */
  function hit(code: string) {
    const known = byCode.get(code);
    if (linkTo) {
      signal(!known);
      if (!known) setStep({ at: "units", code, item: linkTo });
      else if (known.item.id === linkTo.id) {
        setStep({ at: "note", title: "Already linked", text: `${prettyBarcode(code)} already opens ${linkTo.name}.` });
      } else {
        setStep({
          at: "note", title: `This barcode opens ${known.item.name}`,
          text: `A barcode can only belong to one bottle. Move ${prettyBarcode(code)} to ${linkTo.name}?`,
          move: { code, from: known.item, was: known.barcode },
        });
      }
      return;
    }
    signal(known ? found(known.item, known.barcode.units) : false);
    if (known) return;
    if (user.role === "owner") setStep({ at: "pick", code });
    else {
      setStep({ at: "note", title: "This barcode isn't linked yet",
        text: `Ask the owner to link ${prettyBarcode(code)}. For now, find the bottle by name.` });
    }
  }

  function link(s: Extract<Step, { at: "units" }>, units: number) {
    const { code, item, from, was } = s;
    let added = false;
    run(() => linkBarcode(code, item.id, units, from?.id ?? null), `Linked to ${item.name}`,
      () => { added = found(item, units); },
      async () => {
        const r = await (from && was ? linkBarcode(code, from.id, was.units, item.id) : unlinkBarcode(code, item.id));
        if (r.ok) { if (added) onUnfound?.(item, units); setLast(null); setHint(""); }
        return r;
      });
  }

  const onCode = useEffectEvent(hit);
  useEffect(() => {
    let gone = false;
    const off = (msg: string) => { camera.current = null; if (!gone) setCam({ on: false, msg }); };
    const start = async () => {
      try {
        const c = await openCamera(video.current!, frame.current!, {
          code: (k) => onCode(k),
          crowd: () => setHint("Two barcodes in view. Move closer to one."),
          lost: () => off("The camera stopped."),
          broken: () => off("The barcode reader didn't load. Check the connection and try again."),
        });
        if (gone) { c.stop(); return; }
        camera.current = c;
        setLit({ torch: false, zoom: false });
        setHint("");
        setCam({ on: true, msg: "", torch: c.torch, zoom: c.zoom });
      } catch (e) {
        const why = (e as DOMException).name;
        off(why === "NotFoundError" ? "No camera on this device. Use a photo or type the number."
          : why === "SecurityError" ? "The camera only works on the secure (https) version of this site. Use a photo or type the number."
          : why === "NotAllowedError" ? "The camera is blocked. Allow it for this site in your browser settings, or use a photo."
          : "The camera didn't start. Close other apps using it and try again, or use a photo.");
      }
    };
    void start();
    const away = () => {
      if (document.hidden && camera.current) { camera.current.stop(); off("Camera paused while you were away."); }
    };
    document.addEventListener("visibilitychange", away);
    return () => {
      gone = true;
      document.removeEventListener("visibilitychange", away);
      camera.current?.stop();
      camera.current = null;
    };
  }, [attemptNo]);

  useEffect(() => {
    try { sound.current = new AudioContext(); void sound.current.resume(); } catch { /* silent is fine */ }
    return () => { void sound.current?.close(); };
  }, []);

  const asking = step.at !== "scan" || pending;
  useEffect(() => { camera.current?.pause(asking); }, [asking, cam.on]);

  useEffect(() => {
    if (!flash) return;
    const t = setTimeout(() => setFlash(false), 350);
    return () => clearTimeout(t);
  }, [flash]);

  async function toggle(what: "torch" | "zoom") {
    if (await camera.current?.set(what, !lit[what])) setLit((l) => ({ ...l, [what]: !l[what] }));
  }

  const again = () => { setHint(""); setStep(SCAN); };

  return (
    <Modal className="scanner" labelledBy={titleId} onClose={onClose}>
      <div className="sc-cam">
        <video ref={video} playsInline muted hidden={!cam.on} />
        <div ref={frame} className={`sc-frame${flash ? " hit" : ""}${cam.on ? "" : " off"}`} />
        <div className="sc-bar">
          <h2 id={titleId}>{linkTo ? `Link to ${linkTo.name}` : keepGoing ?? "Scan a bottle"}</h2>
          {cam.on && cam.zoom && (
            <button className="sc-sq" aria-pressed={lit.zoom} aria-label="Zoom in twice" onClick={() => toggle("zoom")}>2×</button>
          )}
          {cam.on && cam.torch && (
            <button className="sc-sq" aria-pressed={lit.torch} aria-label="Torch" onClick={() => toggle("torch")}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true">
                <path d="M13 2 5 13h6l-1 9 8-11h-6z" />
              </svg>
            </button>
          )}
          <button className="sc-sq x" aria-label="Close scanner" onClick={onClose}>×</button>
        </div>
        {!cam.on && (
          <div className="sc-idle">
            <p role="status">{cam.msg}</p>
            <button className="btn" onClick={() => { setCam({ on: false, msg: "Starting the camera…" }); setAttemptNo((n) => n + 1); }}>
              Start camera
            </button>
          </div>
        )}
        <div className="sc-say" role="status">
          {cam.on && step.at === "scan" && (hint || "Hold the barcode in the frame")}
        </div>
      </div>

      <div className="sc-panel">
        {step.at === "scan" && (
          <ScanPanel onCode={hit} last={keepGoing ? last : null} onDone={onClose} />
        )}
        {step.at === "pick" && (
          <PickPanel key={step.code} code={step.code} items={items} onSkip={again}
            onPick={(item) => setStep({ at: "units", code: step.code, item })} />
        )}
        {step.at === "units" && (
          <UnitsPanel key={step.code + step.item.id} code={step.code} item={step.item} pending={pending}
            onCancel={again} onLink={(units) => link(step, units)} />
        )}
        {step.at === "note" && (
          <>
            <Heading>{step.title}</Heading>
            <p className="sc-p">{step.text}</p>
            <div className="sc-two">
              <button className="btn ghost" onClick={again}>{step.move ? "Keep it" : "Scan another"}</button>
              {step.move && linkTo ? (
                <button className="btn" onClick={() => setStep({ at: "units", item: linkTo, ...step.move! })}>Move it</button>
              ) : <button className="btn" onClick={onClose}>Close</button>}
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}

/** Takes focus when its panel appears, so a screen reader hears the question. */
function Heading({ children }: { children: React.ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => { ref.current?.focus(); }, []);
  return <h3 ref={ref} tabIndex={-1}>{children}</h3>;
}

function ScanPanel({ onCode, last, onDone }: {
  onCode: (code: string) => void; last: { item: Item; units: number } | null; onDone: () => void;
}) {
  const [typing, setTyping] = useState(false);
  const [num, setNum] = useState("");
  const [msg, setMsg] = useState("");

  async function photo(f: File | undefined) {
    if (!f) return;
    setMsg("Reading the photo…");
    try {
      const keys = await decode(f);
      if (keys.length === 1) { setMsg(""); onCode(keys[0]); return; }
      setMsg(keys.length ? "More than one barcode in that photo. Crop to one."
        : "No barcode found in that photo. Get closer, with the bars sharp and flat.");
    } catch { setMsg("That photo couldn't be read. Try another, or type the number."); }
  }

  return (
    <>
      {last && (
        <div className="sc-last" role="status">
          <span><b>{last.item.name}</b><small>{unitsLabel(last.units)} added</small></span>
          <strong>+{last.units}</strong>
        </div>
      )}
      <div className="sc-two">
        <label className="btn ghost sc-file">
          Use a photo
          <input type="file" accept="image/*" onChange={(e) => { void photo(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        <button className="btn ghost" aria-expanded={typing} onClick={() => setTyping(!typing)}>Type the number</button>
      </div>
      {typing && (
        <form className="sc-type" onSubmit={(e) => {
          e.preventDefault();
          const k = barcodeKey(num);
          if (!k) { setMsg("That number doesn't check out. Enter all the digits, including the small ones at each end."); return; }
          setNum(""); setMsg(""); onCode(k);
        }}>
          <input className="sc-in" autoFocus inputMode="numeric" autoComplete="off" aria-label="Barcode number"
            placeholder="Numbers under the bars" value={num} onChange={(e) => setNum(e.target.value)} />
          <button className="btn">Find</button>
        </form>
      )}
      <p className="sc-err" role="alert">{msg}</p>
      {last && <button className="btn sc-done" onClick={onDone}>Done</button>}
    </>
  );
}

function PickPanel({ code, items, onPick, onSkip }: {
  code: string; items: Item[]; onPick: (i: Item) => void; onSkip: () => void;
}) {
  const [q, setQ] = useState("");
  const needle = q.trim().toLowerCase();
  // Bottles still waiting for a barcode first: those are the likely answers.
  const shown = items.filter((i) => i.name.toLowerCase().includes(needle))
    .sort((a, b) => Math.sign(a.barcodes.length) - Math.sign(b.barcodes.length) || a.name.localeCompare(b.name))
    .slice(0, 8);
  return (
    <>
      <Heading>Which bottle is this?</Heading>
      <p className="sc-p">{prettyBarcode(code)} is new. Pick its bottle once and it will be remembered.</p>
      <input className="sc-in" aria-label="Search a bottle" placeholder="Search a bottle…" autoComplete="off"
        value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="sc-pick">
        {!shown.length && <p className="sc-p">No bottle by that name. Add it in Manage first.</p>}
        {shown.map((i) => (
          <button key={i.id} onClick={() => onPick(i)}>{i.name}<small>{countLabel(i.barcodes.length)}</small></button>
        ))}
      </div>
      <button className="btn ghost sc-done" onClick={onSkip}>Skip this one</button>
    </>
  );
}

function UnitsPanel({ code, item, pending, onLink, onCancel }: {
  code: string; item: Item; pending: boolean; onLink: (units: number) => void; onCancel: () => void;
}) {
  const [isCase, setIsCase] = useState(isCaseCode(code));
  const [size, setSize] = useState(String(item.case_size > 1 ? item.case_size : 12));
  const n = Number(size);
  const ok = !isCase || (Number.isInteger(n) && n >= 2 && n <= 200);
  return (
    <form onSubmit={(e) => { e.preventDefault(); if (ok && !pending) onLink(isCase ? n : 1); }}>
      <Heading>Link to {item.name}</Heading>
      <p className="sc-p">Is {prettyBarcode(code)} on a single bottle or on the case?</p>
      <fieldset className="sc-seg">
        <legend className="sr-only">What this barcode is on</legend>
        <label><input type="radio" name="units" checked={!isCase} onChange={() => setIsCase(false)} />
          Bottle<small>Counts as 1</small></label>
        <label><input type="radio" name="units" checked={isCase} onChange={() => setIsCase(true)} />
          Case<small>Counts the whole case</small></label>
      </fieldset>
      {isCase && (
        <label className="sc-per">
          <input className="sc-in" inputMode="numeric" value={size} onChange={(e) => setSize(e.target.value)} />
          bottles in the case
        </label>
      )}
      <p className="sc-err" role="alert">{ok ? "" : "Enter how many bottles are in the case, from 2 to 200."}</p>
      <div className="sc-two">
        <button type="button" className="btn ghost" onClick={onCancel}>Cancel</button>
        <button className="btn" disabled={!ok || pending}>{pending ? "Linking…" : "Link barcode"}</button>
      </div>
    </form>
  );
}

/** Every barcode that opens this bottle. The owner can add and remove; staff just see them. */
export function LinkedBarcodes({ item, items, user }: { item: Item; items: Item[]; user: SessionUser }) {
  const { pending, run } = useAction();
  const [scanning, setScanning] = useState(false);
  const owner = user.role === "owner";
  if (!owner && !item.barcodes.length) return null;
  return (
    <div className="rcb">
      <div className="lbc-h"><h3>Linked barcodes</h3>{item.barcodes.length > 1 && <span>Any of these opens this bottle</span>}</div>
      {!item.barcodes.length && <p className="sc-p">None yet. Scan the label once and it will open this bottle every time.</p>}
      <ul className="lbc">
        {item.barcodes.map((b) => (
          <li key={b.code}>
            <span><b>{prettyBarcode(b.code)}</b><small>{unitsLabel(b.units)}</small></span>
            {owner && (
              <button disabled={pending} aria-label={`Remove barcode ${prettyBarcode(b.code)}`}
                onClick={() => run(() => unlinkBarcode(b.code, item.id), "Barcode removed", undefined,
                  () => linkBarcode(b.code, item.id, b.units))}>
                Remove
              </button>
            )}
          </li>
        ))}
      </ul>
      {owner && <button className="btn sc-done" onClick={() => setScanning(true)}><ScanIcon />Scan a barcode to link</button>}
      {scanning && (
        <Scanner items={items} user={user} linkTo={item} onFound={() => setScanning(false)} onClose={() => setScanning(false)} />
      )}
    </div>
  );
}

/** Manage: how far along the bar is, and what still needs a barcode. */
export function BarcodesCard({ items, user }: { items: Item[]; user: SessionUser }) {
  const [openId, setOpenId] = useState<number | null>(null);
  const [scanning, setScanning] = useState(false);
  const [missing, setMissing] = useState(false);
  const [q, setQ] = useState("");
  const titleId = useId();
  const done = items.filter((i) => i.barcodes.length).length;
  const needle = q.trim().toLowerCase(), digits = q.replace(/\D/g, "");
  const shown = items.filter((i) => (!missing || !i.barcodes.length)
    && (i.name.toLowerCase().includes(needle)
      || (digits.length > 3 && i.barcodes.some((b) => b.code.includes(digits)))));
  const open = items.find((i) => i.id === openId);
  return (
    <div className="card">
      <div className="ch">
        <h3>Barcodes</h3>
        <span className="badge">{done} of {items.length} bottles</span>
      </div>
      <div className="sc-prog" aria-hidden="true"><i style={{ width: `${items.length ? (done / items.length) * 100 : 0}%` }} /></div>
      <div className="search">
        <input placeholder="Search a name or number…" aria-label="Search barcodes" value={q} autoComplete="off"
          onChange={(e) => setQ(e.target.value)} />
        <button className="scanbtn" onClick={() => setScanning(true)}><ScanIcon />Scan</button>
      </div>
      <div className="chips">
        <button className={`chip${missing ? "" : " on"}`} aria-pressed={!missing} onClick={() => setMissing(false)}>All</button>
        <button className={`chip${missing ? " on" : ""}`} aria-pressed={missing} onClick={() => setMissing(true)}>No barcode yet</button>
      </div>
      <div className="sc-pick mlist">
        {!shown.length && <div className="empty" style={{ padding: 20 }}>No bottles match.</div>}
        {shown.map((i) => (
          <button key={i.id} onClick={() => setOpenId(i.id)}>{i.name}<small>{countLabel(i.barcodes.length)}</small></button>
        ))}
      </div>
      {open && (
        <Modal labelledBy={titleId} onClose={() => setOpenId(null)}>
          <div className="sheet-in">
            <div className="grab" />
            <button className="sheet-close" aria-label="Close" onClick={() => setOpenId(null)}>×</button>
            <h2 className="sname" id={titleId}>{open.name}</h2>
            <LinkedBarcodes item={open} items={items} user={user} />
          </div>
        </Modal>
      )}
      {scanning && (
        <Scanner items={items} user={user} onClose={() => setScanning(false)}
          onFound={(i) => { setScanning(false); setOpenId(i.id); }} />
      )}
    </div>
  );
}
