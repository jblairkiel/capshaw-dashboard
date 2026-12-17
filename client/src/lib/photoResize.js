// Shrinking a photo in the browser before it is uploaded, at a size the
// person picks. A phone takes pictures four or five thousand pixels across;
// the directory shows faces a few hundred pixels wide. Shrinking here means a
// quick upload on a phone, a photo the server will take (it refuses anything
// over MAX_SIDE — routes/profile.js), and no camera details or location left
// in the file, because the picture is drawn afresh as a plain JPEG.
//
// Sizes are the photo's longest side, so a tall picture and a wide one of the
// same choice hold about as much detail.

// The server's cap. Keep in step with MAX_UPLOAD_SIDE in routes/profile.js.
export const MAX_SIDE = 2048;

// The server's limit on bytes. Keep in step with MAX_PHOTO_BYTES there.
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;

// Bigger than any phone's ordinary photo; a file past this is turned away
// before the browser tries to open it.
export const MAX_INPUT_BYTES = 40 * 1024 * 1024;

export const SIZE_CHOICES = [
  { id: 'small',  label: 'Small',       side: 640,  hint: 'Quickest to load' },
  { id: 'medium', label: 'Medium',      side: 1024, hint: 'Sharp on any screen the directory uses' },
  { id: 'large',  label: 'Large',       side: 1600, hint: 'Room to crop faces from a group' },
  { id: 'xl',     label: 'Extra large', side: MAX_SIDE, hint: 'The most the directory keeps' },
];

// One person's photo is shown small; a family photo is shown wide and is
// where faces are cropped from, so it starts a size up.
export const DEFAULT_SIDE = { own: 1024, family: 1600 };

// JPEG quality to try, best first, until the file fits MAX_UPLOAD_BYTES.
export const QUALITIES = [0.88, 0.8, 0.7, 0.6];

// iPhones will not draw on a canvas bigger than this many pixels.
export const MAX_CANVAS_AREA = 16777216;

// Width and height that fit `side` on the longest edge, keeping the shape.
// Never larger than the photo already is.
export function fitWithin(width, height, side) {
  const longest = Math.max(width, height);
  if (longest <= side) return { width, height };
  const k = side / longest;
  return { width: Math.max(1, Math.round(width * k)), height: Math.max(1, Math.round(height * k)) };
}

// The sizes on offer for a photo this big. Choices the photo is already
// smaller than collapse into one "Full size", so nobody is offered a bigger
// picture than they have. `side` is what is passed to fitWithin.
export function choicesFor(width, height) {
  const longest = Math.max(width, height);
  const out = [];
  for (const c of SIZE_CHOICES) {
    if (c.side < longest) {
      out.push({ ...c, ...fitWithin(width, height, c.side) });
    } else {
      out.push({ id: 'full', label: 'Full size', side: longest, hint: 'As big as this photo is', width, height });
      break;
    }
  }
  return out;
}

// The choice to start on: the one for this kind of photo, or the biggest on
// offer when the photo is smaller than that.
export function defaultChoice(choices, kind = 'own') {
  const want = DEFAULT_SIDE[kind] ?? DEFAULT_SIDE.own;
  return choices.find(c => c.side === want) ?? choices.at(-1);
}

// The canvases to draw through on the way down. Halving each time (and
// drawing with high-quality smoothing) keeps fine detail such as hair and
// text from turning to jagged noise, which a single big jump produces in
// some browsers. A step bigger than MAX_CANVAS_AREA is skipped.
export function resizeSteps(from, to, maxArea = MAX_CANVAS_AREA) {
  const steps = [];
  let w = from.width, h = from.height;
  while (w / 2 > to.width && h / 2 > to.height) {
    w = Math.round(w / 2);
    h = Math.round(h / 2);
    if (w * h <= maxArea) steps.push({ width: w, height: h });
  }
  steps.push({ width: to.width, height: to.height });
  return steps;
}

// "180 KB", "3.4 MB".
export function describeBytes(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

// Opens a chosen file as an image. Resolves with the <img> (its natural size
// is the photo's, turned the right way up by the browser).
export function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('That photo could not be opened. Try a JPEG or PNG.'));
    };
    img.src = url;
  });
}

function toBlob(canvas, quality) {
  return new Promise(resolve => canvas.toBlob(resolve, 'image/jpeg', quality));
}

// Draws the image at `size` and hands it back as a JPEG file no bigger than
// MAX_UPLOAD_BYTES. Resolves with { file, width, height, quality }.
export async function resizeToFile(image, size, name = 'photo.jpg') {
  const from = { width: image.naturalWidth, height: image.naturalHeight };
  let source = image;
  let canvas;
  for (const step of resizeSteps(from, size)) {
    canvas = document.createElement('canvas');
    canvas.width = step.width;
    canvas.height = step.height;
    const ctx = canvas.getContext('2d');
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    // A JPEG has no see-through parts: anything transparent in a PNG would
    // come out black, so it goes on white.
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, step.width, step.height);
    ctx.drawImage(source, 0, 0, step.width, step.height);
    source = canvas;
  }

  for (const quality of QUALITIES) {
    const blob = await toBlob(canvas, quality);
    if (!blob) throw new Error('The photo could not be resized');
    if (blob.size <= MAX_UPLOAD_BYTES) {
      return { file: new File([blob], name, { type: 'image/jpeg' }), width: size.width, height: size.height, quality };
    }
  }
  throw new Error('That photo is still too big at this size. Choose a smaller size.');
}

// A filename for the upload: the original's name as a .jpg.
export function jpegName(name) {
  const base = String(name || 'photo').replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return `${base || 'photo'}.jpg`;
}
