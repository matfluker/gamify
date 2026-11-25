import React, { useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { boxVersion, draftImage } from '../drafts.js';
import FacePhoto from './FacePhoto.jsx';
import PhotoCropper from './PhotoCropper.jsx';

// Admin: name the faces from group photos, one at a time. Saving a name makes
// that card live for staff right away and moves on to the next face.
// If the name is already on a card, the admin chooses what to do.
export default function DraftNamer({ game, drafts, startId, onChanged, onClose }) {
  const [index, setIndex] = useState(() => Math.max(0, drafts.findIndex(d => d.id === startId)));
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [dup, setDup] = useState(null);          // { pairId, name } when the name is taken
  const [cropping, setCropping] = useState(null); // context object URL while re-cropping
  const inputRef = useRef(null);

  const draft = drafts[Math.min(index, drafts.length - 1)];
  useEffect(() => { setName(''); setErr(''); setDup(null); inputRef.current?.focus(); }, [draft?.id]);

  if (!draft) {
    return (
      <div className="draft-namer">
        <p className="hub-sub">All faces are named.</p>
        <div className="editor-actions">
          <button type="button" className="btn btn-primary" onClick={onClose}>Done</button>
        </div>
      </div>
    );
  }

  // After a draft is resolved the list reloads without it; stay at the same
  // position so the next face slides in.
  async function resolved() {
    await onChanged();
  }

  async function publish(extra = {}) {
    if (busy) return;
    const clean = name.replace(/\s+/g, ' ').trim();
    if (!extra.replacePairId && !clean) { setErr("Enter the student's name."); return; }
    setBusy(true); setErr('');
    try {
      await api.post(`/api/games/${game.id}/drafts/${draft.id}/publish`, { name: clean, ...extra });
      await resolved();
    } catch (e) {
      if (e.status === 409 && e.data?.duplicate) setDup(e.data.duplicate);
      else setErr(e.message || 'Could not save. Try again.');
    }
    setBusy(false);
  }

  async function discard() {
    if (busy) return;
    setBusy(true); setErr('');
    try {
      await api.del(`/api/games/${game.id}/drafts/${draft.id}`);
      await resolved();
    } catch (e) { setErr(e.message || 'Could not remove. Try again.'); }
    setBusy(false);
  }

  async function openCrop() {
    setErr('');
    try { setCropping(await draftImage(game.id, draft.id, 'context', boxVersion(draft))); }
    catch { setErr('Could not open this photo. Try again.'); }
  }

  if (cropping) {
    return (
      <PhotoCropper
        source={cropping}
        initialBox={draft.box}
        doneLabel="Save crop"
        onCancel={() => setCropping(null)}
        onDone={async (photo, box) => {
          try {
            await api.put(`/api/games/${game.id}/drafts/${draft.id}`, { photo, box });
            await onChanged();
          } catch (e) { setErr(e.message || 'Could not save the crop. Try again.'); }
          setCropping(null);
        }} />
    );
  }

  const left = drafts.length;
  return (
    <div className="draft-namer">
      <div className="muted small draft-count">
        {left === 1 ? '1 face left' : `${left} faces left`}
      </div>

      {dup ? (
        <>
          <p className="hub-sub">There is already a card named <b>{dup.name}</b>. Is this the same kid?</p>
          <div className="dup-compare">
            <figure>
              <FacePhoto gameId={game.id} pairId={dup.pairId} />
              <figcaption className="small muted">Current card</figcaption>
            </figure>
            <figure>
              <DraftPhoto game={game} draft={draft} />
              <figcaption className="small muted">This face</figcaption>
            </figure>
          </div>
          {err ? <div className="form-error" role="alert">{err}</div> : null}
          <div className="dup-actions">
            <button type="button" className="btn btn-secondary" disabled={busy} onClick={discard}>
              Same kid, keep the current photo
            </button>
            <button type="button" className="btn btn-secondary" disabled={busy}
              onClick={() => publish({ replacePairId: dup.pairId })}>
              Same kid, use this photo instead
            </button>
            <button type="button" className="btn btn-primary" disabled={busy}
              onClick={() => publish({ keepBoth: true })}>
              Different kid, keep both
            </button>
            <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setDup(null)}>
              Change the name
            </button>
          </div>
        </>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); publish(); }}>
          <div className="editor-photo">
            <DraftPhoto game={game} draft={draft} />
          </div>
          <div className="editor-photo-actions">
            <button type="button" className="btn btn-secondary small" onClick={openCrop} disabled={busy}>
              Fix crop
            </button>
          </div>

          <label className="field-label" htmlFor="draft-name">Name on the back of the card</label>
          <input id="draft-name" ref={inputRef} className="text-input" value={name} maxLength={40}
            onChange={(e) => { setName(e.target.value); setErr(''); }}
            autoCapitalize="words" autoCorrect="off" autoComplete="off" spellCheck={false}
            enterKeyHint="next" placeholder="First name" />

          {err ? <div className="form-error" role="alert">{err}</div> : null}

          <div className="editor-actions">
            <button type="button" className="btn btn-ghost" disabled={busy || left < 2}
              onClick={() => setIndex(i => (i + 1) % left)}>
              Skip for now
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Save name'}
            </button>
          </div>
          <div className="danger-zone">
            <button type="button" className="btn btn-ghost danger-link" onClick={discard} disabled={busy}>
              Not a student, remove this face
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

export function DraftPhoto({ game, draft, size, className = '' }) {
  const v = boxVersion(draft);
  const [url, setUrl] = useState(null);
  useEffect(() => {
    let cancelled = false;
    setUrl(null);
    draftImage(game.id, draft.id, 'photo', v).then(u => { if (!cancelled) setUrl(u); }).catch(() => {});
    return () => { cancelled = true; };
  }, [game.id, draft.id, v]);
  const style = size ? { width: size, height: size } : undefined;
  return (
    <div className={`face-photo ${url ? 'ready' : ''} ${className}`} style={style}>
      {url ? <img src={url} alt="Face to name" draggable={false} /> : <div className="face-photo-loading" />}
    </div>
  );
}
