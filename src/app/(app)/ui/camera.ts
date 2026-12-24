// The camera and barcode reader behind the Scanner. No React in here.

import { prepareZXingModule, readBarcodes, type ReaderOptions } from "zxing-wasm/reader";
import { barcodeKey, scanGate } from "@/lib/barcode";

// Safari has no BarcodeDetector, so every browser uses the same bundled reader. It is
// served from this site, matching the installed package, rather than the library's CDN.
const WASM = new URL("zxing-wasm/reader/zxing_reader.wasm", import.meta.url).href;

const OPTIONS: ReaderOptions = {
  formats: ["EAN13", "EAN8", "UPCA", "UPCE", "ITF14"],
  tryHarder: true, tryRotate: true, maxNumberOfSymbols: 3,
};

let loading: Promise<unknown> | null = null;
export function loadReader(): Promise<unknown> {
  loading ??= Promise.resolve(prepareZXingModule({
    overrides: { locateFile: () => WASM }, fireImmediately: true,
  })).catch((e) => { loading = null; throw e; });
  return loading;
}

/** Every distinct valid barcode in a photo or a camera frame. */
export async function decode(src: Blob | ImageData): Promise<string[]> {
  await loadReader();
  const found = await readBarcodes(src, OPTIONS);
  const keys = found.filter((r) => r.isValid).map((r) => barcodeKey(r.text, r.format));
  return [...new Set(keys.filter((k): k is string => k !== null))];
}

// Torch, zoom and focus are real on phones but missing from TypeScript's DOM types.
type PhoneCaps = MediaTrackCapabilities & { torch?: boolean; zoom?: { max: number }; focusMode?: string[] };

export type Camera = {
  torch: boolean; zoom: boolean;
  set: (what: "torch" | "zoom", on: boolean) => Promise<boolean>;
  /** Stop reading while a question is on screen. */
  pause: (on: boolean) => void;
  stop: () => void;
};

export async function openCamera(
  video: HTMLVideoElement, frame: HTMLElement,
  on: { code: (key: string) => void; crowd: () => void; lost: () => void; broken: () => void },
): Promise<Camera> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new DOMException("no camera API", window.isSecureContext ? "NotFoundError" : "SecurityError");
  }
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
  });
  const [track] = stream.getVideoTracks();
  let live = true, paused = false, last: string | null = null, gate = scanGate();
  const stop = () => {
    live = false;
    stream.getTracks().forEach((t) => t.stop());
    if (video.srcObject === stream) video.srcObject = null;
  };
  const constrain = (c: object) =>
    track.applyConstraints({ advanced: [c as MediaTrackConstraintSet] }).then(() => true, () => false);

  track.onended = () => { if (live) { stop(); on.lost(); } };
  try {
    video.srcObject = stream;
    await video.play();
  } catch (e) { stop(); throw e; }

  const caps = (track.getCapabilities?.() ?? {}) as PhoneCaps;
  if (caps.focusMode?.includes("continuous")) void constrain({ focusMode: "continuous" });

  const canvas = document.createElement("canvas");
  const cx = canvas.getContext("2d", { willReadFrequently: true })!;
  /** Only what is inside the frame, so the bottle next to it can't be picked up. */
  const grab = () => {
    const v = video.getBoundingClientRect(), f = frame.getBoundingClientRect();
    const scale = Math.max(v.width / video.videoWidth, v.height / video.videoHeight); // object-fit: cover
    const w = Math.min(video.videoWidth, f.width / scale), h = Math.min(video.videoHeight, f.height / scale);
    const fit = Math.min(1, 1280 / w);
    canvas.width = Math.max(1, w * fit); canvas.height = Math.max(1, h * fit);
    cx.drawImage(video, (video.videoWidth - w) / 2, (video.videoHeight - h) / 2, w, h, 0, 0, canvas.width, canvas.height);
    return cx.getImageData(0, 0, canvas.width, canvas.height);
  };

  void (async () => {
    try { await loadReader(); } catch { if (live) { stop(); on.broken(); } return; }
    while (live) {
      if (!paused && video.videoWidth && frame.clientWidth) {
        try {
          const keys = await decode(grab());
          if (live && !paused) {
            if (keys.length > 1) on.crowd();
            else if (keys[0] && gate(keys[0], performance.now())) on.code(last = keys[0]);
          }
        } catch (e) { console.warn("[scan]", e); } // one bad frame; the next is 40ms away
      }
      await new Promise((r) => setTimeout(r, 40));
    }
  })();

  return {
    torch: !!caps.torch, zoom: (caps.zoom?.max ?? 1) >= 2,
    set: (what, onNow) => constrain(what === "torch" ? { torch: onNow } : { zoom: onNow ? 2 : 1 }),
    pause: (p) => {
      // The label just answered for is usually still in view: it must not scan again.
      if (paused && !p) gate = scanGate(last, performance.now());
      paused = p;
    },
    stop,
  };
}
