import {inflateSync, deflateSync, crc32} from 'node:zlib';

/** A picture as packed RGB, three bytes a pixel. */
export type Bitmap = {width: number; height: number; data: Uint8Array};

/** Reads a browser screenshot: an 8-bit RGB or RGBA PNG that isn't interlaced. */
export function decode(png: Buffer): Bitmap {
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20), type = png[25];
  if (png[24] !== 8 || (type !== 2 && type !== 6) || png[28]) throw new Error('Not a browser screenshot');
  const parts: Buffer[] = [];
  for (let at = 8; at < png.length;) {
    const length = png.readUInt32BE(at);
    if (png.toString('latin1', at + 4, at + 8) === 'IDAT') parts.push(png.subarray(at + 8, at + 8 + length));
    at += length + 12;
  }
  const raw = inflateSync(Buffer.concat(parts)), size = type === 6 ? 4 : 3, stride = width * size;
  const data = new Uint8Array(width * height * 3);
  let above = new Uint8Array(stride), row = new Uint8Array(stride);
  for (let y = 0, at = 0; y < height; y++) {
    const filter = raw[at++];
    for (let x = 0; x < stride; x++, at++) {
      const a = x >= size ? row[x - size] : 0, b = above[x];
      let add = 0;
      if (filter === 1) add = a;
      else if (filter === 2) add = b;
      else if (filter === 3) add = (a + b) >> 1;
      else if (filter === 4) {
        const c = x >= size ? above[x - size] : 0, p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      row[x] = raw[at] + add;
    }
    for (let x = 0, to = y * width * 3; x < stride; x += size, to += 3) { data[to] = row[x]; data[to + 1] = row[x + 1]; data[to + 2] = row[x + 2]; }
    [above, row] = [row, above];
  }
  return {width, height, data};
}

export function encode({width, height, data}: Bitmap): Buffer {
  const raw = Buffer.alloc(height * (width * 3 + 1));
  for (let y = 0; y < height; y++) raw.set(data.subarray(y * width * 3, (y + 1) * width * 3), y * (width * 3 + 1) + 1);
  const chunk = (type: string, body: Buffer) => {
    const out = Buffer.alloc(body.length + 12);
    out.writeUInt32BE(body.length, 0); out.write(type, 4, 'latin1'); body.copy(out, 8);
    out.writeUInt32BE(crc32(out.subarray(4, 8 + body.length)), 8 + body.length);
    return out;
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(raw, {level: 3})), chunk('IEND', Buffer.alloc(0))]);
}
