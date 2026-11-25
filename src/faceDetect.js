// Finds faces in a group photo, right in the browser (no service, no key).
//
// Uses the open-source SSD MobileNet face detector (@vladmandic/face-api). The
// model looks at a 512px version of whatever it is given, so in a big group
// photo each face would shrink to a few pixels and be missed. We therefore
// look at the whole photo AND at overlapping tiles of it, then merge the
// results, so small faces in the back row are found too.
//
// Loaded only on the admin's upload screen (dynamic import), so staff never
// download the model.

const MODEL_URL = '/models';
const MIN_SCORE = 0.5;
const TILE = 900;          // source pixels per tile side
const OVERLAP = 0.3;       // tiles overlap so a face on a seam is whole in one

let faceapiPromise = null;
function loadFaceApi() {
  if (!faceapiPromise) {
    faceapiPromise = (async () => {
      const faceapi = await import('@vladmandic/face-api/dist/face-api.esm.js');
      await faceapi.tf.ready();
      await faceapi.nets.ssdMobilenetv1.loadFromUri(MODEL_URL);
      return faceapi;
    })();
    faceapiPromise.catch(() => { faceapiPromise = null; });
  }
  return faceapiPromise;
}

// Start downloading the model early (e.g. when the upload screen opens).
export function warmUpFaceDetector() { loadFaceApi().catch(() => {}); }

function iou(a, b) {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / (a.w * a.h + b.w * b.h - inter || 1);
}
// How much of the smaller box sits inside the bigger one.
function containment(a, b) {
  const x1 = Math.max(a.x, b.x), y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w), y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  return inter / (Math.min(a.w * a.h, b.w * b.h) || 1);
}

function merge(boxes) {
  const sorted = boxes.slice().sort((a, b) => b.score - a.score);
  const kept = [];
  for (const b of sorted) {
    if (kept.some(k => iou(k, b) > 0.3 || containment(k, b) > 0.6)) continue;
    kept.push(b);
  }
  return kept;
}

function tileStarts(len) {
  if (len <= TILE) return [0];
  const step = TILE * (1 - OVERLAP);
  const n = Math.ceil((len - TILE) / step) + 1;
  const out = [];
  for (let i = 0; i < n; i++) out.push(Math.round(i * (len - TILE) / (n - 1)));
  return out;
}

// canvas: an HTMLCanvasElement holding the whole photo.
// Returns face boxes in canvas pixels: [{ x, y, w, h, score }], left to right,
// top row first.
export async function detectFaces(canvas, onProgress) {
  const faceapi = await loadFaceApi();
  const opts = new faceapi.SsdMobilenetv1Options({ minConfidence: MIN_SCORE, maxResults: 200 });
  const W = canvas.width, H = canvas.height;

  const regions = [{ x: 0, y: 0, w: W, h: H }];
  if (Math.max(W, H) > TILE * 1.2) {
    for (const y of tileStarts(H)) for (const x of tileStarts(W)) {
      regions.push({ x, y, w: Math.min(TILE, W), h: Math.min(TILE, H) });
    }
  }

  const tile = document.createElement('canvas');
  const found = [];
  for (let i = 0; i < regions.length; i++) {
    const r = regions[i];
    let input = canvas;
    if (i > 0) {
      tile.width = r.w; tile.height = r.h;
      tile.getContext('2d').drawImage(canvas, r.x, r.y, r.w, r.h, 0, 0, r.w, r.h);
      input = tile;
    }
    const dets = await faceapi.detectAllFaces(input, opts);
    for (const d of dets) {
      const b = d.box;
      // A face cut off by a tile's edge comes back as a partial, off-center
      // box. Overlap guarantees it is whole in a neighbouring tile, so drop
      // it here (edges that are the photo's own edges are fine).
      if (i > 0) {
        const m = 4;
        const cutL = r.x > 0 && b.x < m;
        const cutT = r.y > 0 && b.y < m;
        const cutR = r.x + r.w < W && b.x + b.width > r.w - m;
        const cutB = r.y + r.h < H && b.y + b.height > r.h - m;
        if (cutL || cutT || cutR || cutB) continue;
      }
      found.push({ x: r.x + b.x, y: r.y + b.y, w: b.width, h: b.height, score: d.score });
    }
    onProgress?.((i + 1) / regions.length);
    // Let the page breathe between tiles so the progress bar can paint.
    await new Promise(res => setTimeout(res, 0));
  }

  const faces = merge(found).filter(f => f.w >= 12 && f.h >= 12);
  // Reading order: group into rows by vertical center, then left to right.
  faces.sort((a, b) => (a.y + a.h / 2) - (b.y + b.h / 2));
  const rows = [];
  for (const f of faces) {
    const row = rows.find(rw => Math.abs(rw.cy - (f.y + f.h / 2)) < f.h * 0.6);
    if (row) row.items.push(f); else rows.push({ cy: f.y + f.h / 2, items: [f] });
  }
  return rows.flatMap(rw => rw.items.sort((a, b) => a.x - b.x));
}

// Square card crop around a face: head plus a little shoulder, face a touch
// above center. Returned in canvas pixels, always inside the photo.
export function cardBoxFor(face, W, H) {
  let size = Math.max(face.w, face.h) * 2.1;
  size = Math.min(size, W, H);
  const cx = face.x + face.w / 2;
  const cy = face.y + face.h / 2 + face.h * 0.15;
  return clampSquare(cx - size / 2, cy - size / 2, size, W, H);
}

// A wider square around a card box, kept with the draft so the admin can
// re-crop (zoom out, slide over) later without the original group photo.
export function contextBoxFor(card, W, H) {
  const size = Math.min(card.size * 2.4, W, H);
  const cx = card.x + card.size / 2, cy = card.y + card.size / 2;
  return clampSquare(cx - size / 2, cy - size / 2, size, W, H);
}

function clampSquare(x, y, size, W, H) {
  return {
    x: Math.round(Math.min(Math.max(0, x), W - size)),
    y: Math.round(Math.min(Math.max(0, y), H - size)),
    size: Math.round(size),
  };
}
