const { imageSize } = require('../lib/photoStore');

// Reading a photo's width and height from its header, for the upload cap in
// routes/profile.js. Nothing is decoded, so these are headers alone.

const u16be = n => [(n >> 8) & 0xff, n & 0xff];
const u16le = n => [n & 0xff, (n >> 8) & 0xff];
const u24le = n => [n & 0xff, (n >> 8) & 0xff, (n >> 16) & 0xff];

function jpeg(width, height, { before = [], sof = 0xc0 } = {}) {
  return Buffer.from([
    0xff, 0xd8,
    ...before,
    0xff, 0xe0, 0x00, 0x10, ...Buffer.from('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0,  // APP0
    0xff, 0xc4, 0x00, 0x04, 0x00, 0x00,                                            // DHT: not a frame
    0xff, sof, 0x00, 0x11, 0x08, ...u16be(height), ...u16be(width), 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1,
    0xff, 0xd9,
  ]);
}

function png(width, height) {
  const b = Buffer.alloc(33);
  Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').copy(b);
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

function gif(width, height) {
  return Buffer.from([...Buffer.from('GIF89a'), ...u16le(width), ...u16le(height), 0, 0, 0, 0, 0, 0]);
}

function webp(chunk, body) {
  const head = Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.from(chunk), Buffer.alloc(4)]);
  return Buffer.concat([head, Buffer.from(body), Buffer.alloc(8)]);
}

describe('imageSize', () => {
  test('a JPEG, past the other markers to its frame', () => {
    expect(imageSize(jpeg(4032, 3024))).toEqual({ width: 4032, height: 3024 });
  });

  test('a progressive JPEG, and one with fill bytes and restart markers before its first marker', () => {
    expect(imageSize(jpeg(640, 480, { sof: 0xc2 }))).toEqual({ width: 640, height: 480 });
    expect(imageSize(jpeg(800, 600, { before: [0xff, 0xff, 0xd0, 0xff, 0x01] }))).toEqual({ width: 800, height: 600 });
  });

  test('a JPEG whose markers are broken or that has no frame gives no size', () => {
    expect(imageSize(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x00, ...Array(20).fill(0)]))).toBeNull();
    expect(imageSize(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0, 0x12, ...Array(20).fill(0)]))).toBeNull();
    expect(imageSize(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0, 0xff, 0xd9, ...Array(4).fill(0)]))).toBeNull();
    expect(imageSize(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0, 0, 0, 0, 0, 0]))).toBeNull();
  });

  test('a PNG', () => {
    expect(imageSize(png(3000, 2000))).toEqual({ width: 3000, height: 2000 });
  });

  test('a GIF', () => {
    expect(imageSize(gif(320, 240))).toEqual({ width: 320, height: 240 });
  });

  test('each kind of WebP', () => {
    expect(imageSize(webp('VP8 ', [0, 0, 0, 0x9d, 0x01, 0x2a, ...u16le(1920), ...u16le(1080)]))).toEqual({ width: 1920, height: 1080 });
    const bits = (2999) | (1999 << 14);
    expect(imageSize(webp('VP8L', [0x2f, ...[bits & 0xff, (bits >> 8) & 0xff, (bits >> 16) & 0xff, (bits >>> 24) & 0xff]]))).toEqual({ width: 3000, height: 2000 });
    expect(imageSize(webp('VP8X', [0, 0, 0, 0, ...u24le(4095), ...u24le(3071)]))).toEqual({ width: 4096, height: 3072 });
    expect(imageSize(webp('ALPH', [0, 0, 0, 0]))).toBeNull();
  });

  test('anything that is not a photo, or a zero size, gives no size', () => {
    expect(imageSize(Buffer.from('not a picture at all'))).toBeNull();
    expect(imageSize(png(0, 10))).toBeNull();
  });
});
