import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { squareJpeg } from '../drafts.js';
import { cardBoxFor, contextBoxFor, detectFaces, warmUpFaceDetector } from '../faceDetect.js';
import PhotoCropper from './PhotoCropper.jsx';

// Admin: choose one or more group photos. Every face found becomes a draft
// card (photo, no name yet) that waits in "Needs names" until it is named.
// If a kid was missed, "Crop someone by hand" adds them from the same photo.

const MAX_SIDE = 3200;              // working size of a group photo
const CARD_PX = 512;
const CONTEXT_PX = 900;
const MAX_BYTES = 280 * 1024;

export default function GroupPhotoUpload({ game, onDone }) {
  const fileRef = useRef(null);
  const [stage, setStage] = useState('pick');   // pick | working | done
  const [status, setStatus] = useState('');
  const [progress, setProgress] = useState(0);
  const [results, setResults] = useState([]);   // [{ name, canvas, url, count, error }]
  const [handCrop, setHandCrop] = useState(null); // result index being hand-cropped
  const [err, setErr] = useState('');

  useEffect(() => { warmUpFaceDetector(); }, []);
  const urlsRef = useRef([]);
  useEffect(() => () => urlsRef.current.forEach(u => URL.revokeObjectURL(u)), []);

  async function saveDraft(canvas, card) {
    const ctxBox = contextBoxFor(card, canvas.width, canvas.height);
    const photo = squareJpeg(canvas, card, CARD_PX, MAX_BYTES).url;
    const ctx = squareJpeg(canvas, ctxBox, CONTEXT_PX, MAX_BYTES);
    const box = {
      x: (card.x - ctxBox.x) * ctx.scale,
      y: (card.y - ctxBox.y) * ctx.scale,
      size: card.size * ctx.scale,
    };
    await api.post(`/api/games/${game.id}/drafts`, { photo, context: ctx.url, box });
  }

  async function pickFiles(e) {
    const files = [...(e.target.files || [])].filter(f => !f.type || f.type.startsWith('image/'));
    e.target.value = '';
    if (!files.length) return;
    setErr(''); setStage('working'); setProgress(0);

    const out = [...results];
    for (let i = 0; i < files.length; i++) {
      const label = files.length > 1 ? `Photo ${i + 1} of ${files.length}: ` : '';
      const entry = { name: files[i].name, canvas: null, url: null, count: 0, error: '' };
      out.push(entry);
      try {
        setStatus(`${label}opening…`);
        const { canvas, url } = await loadToCanvas(files[i]);
        entry.canvas = canvas; entry.url = url; urlsRef.current.push(url);

        setStatus(`${label}finding faces…`);
        const faces = await detectFaces(canvas, p => setProgress((i + p * 0.6) / files.length));

        for (let f = 0; f < faces.length; f++) {
          setStatus(`${label}saving face ${f + 1} of ${faces.length}…`);
          await saveDraft(canvas, cardBoxFor(faces[f], canvas.width, canvas.height));
          entry.count++;
          setProgress((i + 0.6 + 0.4 * (f + 1) / faces.length) / files.length);
        }
      } catch (e2) {
        entry.error = /model|fetch|load/i.test(String(e2?.message))
          ? 'Could not start face finding. Check your connection, or crop by hand.'
          : (e2?.message || 'Something went wrong with this photo.');
      }
      setResults([...out]);
    }
    setStage('done');
  }

  if (handCrop != null) {
    const r = results[handCrop];
    return (
      <PhotoCropper
        source={r.url}
        doneLabel="Add this face"
        onCancel={() => setHandCrop(null)}
        onDone={async (_dataUrl, box) => {
          try {
            await saveDraft(r.canvas, box);
            r.count++;
            setResults([...results]);
          } catch (e2) { setErr(e2.message || 'Could not save that face. Try again.'); }
          setHandCrop(null);
        }} />
    );
  }

  const total = results.reduce((n, r) => n + r.count, 0);
  return (
    <div className="group-upload">
      <input ref={fileRef} type="file" accept="image/*" multiple className="visually-hidden"
        onChange={pickFiles} tabIndex={-1} aria-hidden="true" />

      {stage === 'pick' && (
        <>
          <p className="hub-sub">
            Choose one or more group photos. Every face the app finds becomes a card
            waiting for a name. You can fix any crop before naming it.
          </p>
          <button type="button" className="btn btn-primary add-student" onClick={() => fileRef.current?.click()}>
            Choose group photos
          </button>
        </>
      )}

      {stage === 'working' && (
        <div className="upload-progress" role="status">
          <div className="progress-bar"><div style={{ width: `${Math.round(progress * 100)}%` }} /></div>
          <p className="muted small">{status}</p>
          <p className="muted small">Keep this screen open.</p>
        </div>
      )}

      {stage === 'done' && (
        <>
          <p className="hub-sub">
            {total === 1 ? 'Found 1 face.' : `Found ${total} faces.`} They are waiting under Needs names.
          </p>
          <div className="upload-results">
            {results.map((r, i) => (
              <div key={i} className="upload-result">
                {r.url ? <img src={r.url} alt="" className="upload-thumb" /> : <div className="upload-thumb" />}
                <div className="upload-result-main">
                  <div className="small">{r.count} {r.count === 1 ? 'face' : 'faces'}</div>
                  {r.error ? <div className="form-error small">{r.error}</div> : null}
                  {r.canvas ? (
                    <button type="button" className="btn btn-ghost small" onClick={() => setHandCrop(i)}>
                      Missed someone? Crop by hand
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
          {err ? <div className="form-error" role="alert">{err}</div> : null}
          <div className="editor-actions">
            <button type="button" className="btn btn-ghost" onClick={() => fileRef.current?.click()}>More photos</button>
            <button type="button" className="btn btn-primary" onClick={onDone}>Start naming</button>
          </div>
        </>
      )}
    </div>
  );
}

// Decodes a photo (EXIF rotation applied by the browser) into a canvas no
// bigger than MAX_SIDE, and an object URL of that canvas for the cropper.
async function loadToCanvas(file) {
  const src = URL.createObjectURL(file);
  try {
    const img = await new Promise((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('That photo could not be opened.'));
      el.src = src;
    });
    const k = Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(img.naturalWidth * k);
    canvas.height = Math.round(img.naturalHeight * k);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise(res => canvas.toBlob(res, 'image/jpeg', 0.9));
    return { canvas, url: URL.createObjectURL(blob) };
  } finally {
    URL.revokeObjectURL(src);
  }
}
