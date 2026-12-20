'use strict';

const {readFile, writeFile} = require('node:fs/promises');
const {promisify} = require('node:util');
const deflate = promisify(require('node:zlib').deflate);
const {unsigned: crc32} = require('buffer-crc32');

const signature = Buffer.from('89504e470d0a1a0a', 'hex');

async function read(input, snapshot = false) {
    const bounded = typeof input === 'object' && input !== null && !Buffer.isBuffer(input);
    const source = bounded ? input.source : input;
    if (typeof source !== 'string' && !Buffer.isBuffer(source)) {
        throw new TypeError('Expected a PNG path, Buffer or {source, boundingBox}');
    }
    const data = typeof source === 'string' ? await readFile(source) : snapshot ? Buffer.from(source) : source;
    if (data.length < 45 || !data.subarray(0, 8).equals(signature) ||
        data.readUInt32BE(8) !== 13 || data.toString('latin1', 12, 16) !== 'IHDR') {
        throw new TypeError('Invalid PNG header');
    }
    const width = data.readUInt32BE(16);
    const height = data.readUInt32BE(20);
    if (!width || !height || width * height > 64 * 1024 * 1024) {
        throw new RangeError('Invalid PNG dimensions or image exceeds 64 megapixels');
    }
    if (!bounded) return {data, width, height};

    const {left, top, right, bottom} = input.boundingBox ?? {};
    if (![left, top, right, bottom].every(Number.isInteger) ||
        left < 0 || top < 0 || right < left || bottom < top || right >= width || bottom >= height) {
        throw new TypeError('Invalid boundingBox for this PNG');
    }
    return {
        data, box: {left, top, right, bottom},
        width: right - left + 1, height: bottom - top + 1
    };
}

function chunk(name, data) {
    const result = Buffer.allocUnsafe(data.length + 12);
    result.writeUInt32BE(data.length, 0);
    result.write(name, 4, 'ascii');
    data.copy(result, 8);
    result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4);
    return result;
}

class DiffImage {
    #pixels;

    constructor(width, height, pixels) {
        this.width = width;
        this.height = height;
        this.#pixels = pixels;
        Object.freeze(this);
    }

    async init() {
        // The native comparison has already filled the RGBA buffer.
    }

    getActualCoord(x, y) {
        return {x, y};
    }

    getPixel(x, y) {
        const offset = (this.width * y + x) * 4;
        return {R: this.#pixels[offset], G: this.#pixels[offset + 1], B: this.#pixels[offset + 2]};
    }

    async createBuffer(extension = 'png') {
        if (extension === 'raw') return Buffer.from(this.#pixels);
        if (extension !== 'png') throw new TypeError('Expected png or raw');

        // Match looks-same's unfiltered RGBA rows and zlib level for byte-identical reports.
        const header = Buffer.alloc(13);
        header.writeUInt32BE(this.width, 0);
        header.writeUInt32BE(this.height, 4);
        header[8] = 8;
        header[9] = 6;
        const stride = this.width * 4;
        const rows = Buffer.allocUnsafe((stride + 1) * this.height);
        for (let y = 0; y < this.height; y++) {
            const offset = y * (stride + 1);
            rows[offset] = 0;
            this.#pixels.copy(rows, offset + 1, y * stride, (y + 1) * stride);
        }
        const compressed = await deflate(rows, {level: 3});
        return Buffer.concat([
            signature, chunk('IHDR', header), chunk('IDAT', compressed), chunk('IEND', Buffer.alloc(0))
        ]);
    }

    async save(path) {
        await writeFile(path, await this.createBuffer());
    }
}

module.exports = {read, DiffImage};
