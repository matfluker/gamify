// Draft faces (admin only): faces found in a group photo, waiting for a name.
import { api } from './api.js';

const urls = new Map();   // `${draftId}:${which}:${version}` -> Promise<objectURL>

// version changes whenever the draft is re-cropped (we use its box).
export function draftImage(gameId, draftId, which, version = '') {
  const key = `${draftId}:${which}:${version}`;
  if (!urls.has(key)) {
    const p = api.getBlob(`/api/games/${gameId}/drafts/${draftId}/${which}`)
      .then(blob => URL.createObjectURL(blob));
    p.catch(() => { if (urls.get(key) === p) urls.delete(key); });
    urls.set(key, p);
  }
  return urls.get(key);
}

export function boxVersion(draft) {
  const b = draft?.box || {};
  return `${b.x},${b.y},${b.size}`;
}

// Draws `box` (source pixels, square) of `img` into a size x size JPEG data
// URL, stepping quality down until it is under maxBytes.
export function squareJpeg(img, box, size, maxBytes) {
  const out = Math.min(size, Math.round(box.size)) || size;
  const canvas = document.createElement('canvas');
  canvas.width = out; canvas.height = out;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, out, out);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, box.x, box.y, box.size, box.size, 0, 0, out, out);
  let q = 0.86;
  let url = canvas.toDataURL('image/jpeg', q);
  while (url.length * 0.75 > maxBytes && q > 0.45) {
    q -= 0.1;
    url = canvas.toDataURL('image/jpeg', q);
  }
  return { url, scale: out / box.size };
}
