import { useEffect, useRef, useState } from 'react';
import { ScrollLock } from '../lib/scrollLock';
import {
  loadImage, choicesFor, defaultChoice, resizeToFile, describeBytes, jpegName, MAX_INPUT_BYTES,
} from '../lib/photoResize';

// Choosing how big a photo is kept, before it is uploaded. Opens on the photo
// just picked: the sizes on offer (never bigger than the photo is), a preview
// of the photo at the chosen size, and how big the upload will be. Nothing is
// sent until "Upload photo". See lib/photoResize.js for how it is shrunk.

export default function PhotoResizer({ file, kind = 'own', title, busy, saveError, onResized, onClose }) {
  const [image, setImage] = useState(null);
  const [choices, setChoices] = useState([]);
  const [choiceId, setChoiceId] = useState(null);
  const [result, setResult] = useState(null);
  const [preview, setPreview] = useState('');
  const [actual, setActual] = useState(false);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(true);
  const latest = useRef(0);

  // Open the photo and settle on the starting size.
  useEffect(() => {
    let live = true;
    if (file.size > MAX_INPUT_BYTES) {
      setError(`That file is ${describeBytes(file.size)}, too big to open here. Choose a photo under ${describeBytes(MAX_INPUT_BYTES)}.`);
      setWorking(false);
      return undefined;
    }
    loadImage(file).then(
      img => {
        if (!live) return;
        const list = choicesFor(img.naturalWidth, img.naturalHeight);
        setImage(img);
        setChoices(list);
        setChoiceId(defaultChoice(list, kind).id);
      },
      err => { if (live) { setError(err.message); setWorking(false); } },
    );
    return () => { live = false; };
  }, [file, kind]);

  // Shrink to the chosen size whenever it changes, for the preview and upload.
  const choice = choices.find(c => c.id === choiceId);
  useEffect(() => {
    if (!image || !choice) return;
    const run = ++latest.current;
    setWorking(true);
    setError('');
    resizeToFile(image, { width: choice.width, height: choice.height }, jpegName(file.name)).then(
      out => { if (run === latest.current) { setResult(out); setWorking(false); } },
      err => { if (run === latest.current) { setResult(null); setError(err.message); setWorking(false); } },
    );
  }, [image, choice, file.name]);

  // The preview is the very file that will be uploaded.
  useEffect(() => {
    if (!result) { setPreview(''); return undefined; }
    const url = URL.createObjectURL(result.file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [result]);

  const ready = result && !working && !busy;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4" onClick={e => e.target === e.currentTarget && onClose()}>
      <ScrollLock />
      <div role="dialog" aria-label={title} className="bg-white rounded-xl shadow-2xl w-full max-w-2xl popup-fit-tall flex flex-col">
        <div className="flex items-center justify-between px-5 py-4 border-b border-gray-100">
          <h3 className="font-semibold text-church-navy">{title}</h3>
          <button onClick={onClose} aria-label="Close" className="text-gray-400 hover:text-gray-600">
            <svg className="w-5 h-5" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" /></svg>
          </button>
        </div>

        <div className="overflow-y-auto p-4 space-y-4">
          <div
            className={`rounded-lg bg-church-navy/5 ${actual ? 'overflow-auto max-h-[50vh]' : 'flex items-center justify-center h-64'}`}
          >
            {preview
              ? <img src={preview} alt="Preview at the chosen size" className={actual ? 'max-w-none' : 'max-h-64 max-w-full object-contain'} />
              : <p className="text-xs text-gray-400 py-24 text-center">{working ? 'Getting the preview ready…' : 'No preview'}</p>}
          </div>

          {choices.length > 0 && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold text-church-navy">Final size</legend>
              <p className="text-xs text-gray-500">
                Your photo is {image.naturalWidth} × {image.naturalHeight} pixels ({describeBytes(file.size)}).
                Pick how big it is kept. Smaller loads faster; bigger keeps more detail.
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {choices.map(c => (
                  <label
                    key={c.id}
                    className={`flex items-start gap-2 rounded-lg border px-3 py-2 cursor-pointer text-sm ${c.id === choiceId ? 'border-church-gold bg-church-gold/10' : 'border-gray-200 hover:bg-gray-50'}`}
                  >
                    <input
                      type="radio"
                      name="photo-size"
                      value={c.id}
                      checked={c.id === choiceId}
                      onChange={() => setChoiceId(c.id)}
                      className="mt-1"
                    />
                    <span>
                      <span className="font-medium text-church-navy">{c.label}</span>
                      <span className="text-gray-500"> · {c.width} × {c.height}</span>
                      {c.id === defaultChoice(choices, kind).id && <span className="text-xs text-church-gold font-medium"> · Suggested</span>}
                      <span className="block text-xs text-gray-500">{c.hint}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}

          {result && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-gray-600">
              <p aria-live="polite">
                Will upload at {result.width} × {result.height} pixels, {describeBytes(result.file.size)}.
              </p>
              <label className="flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={actual} onChange={e => setActual(e.target.checked)} />
                Show actual pixels
              </label>
            </div>
          )}
          {(error || saveError) && <p className="text-xs text-red-600">{error || saveError}</p>}
        </div>

        <div className="px-5 py-4 border-t border-gray-100 flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 rounded-lg text-sm text-gray-600 hover:bg-gray-50 border border-gray-200">Cancel</button>
          <button onClick={() => onResized(result.file)} disabled={!ready} className="btn-primary text-sm disabled:opacity-50">
            {busy ? 'Saving…' : 'Upload photo'}
          </button>
        </div>
      </div>
    </div>
  );
}
