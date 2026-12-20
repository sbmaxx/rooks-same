'use strict';

const {readFile, writeFile} = require('node:fs/promises');
const {promisify} = require('node:util');
const deflate = promisify(require('node:zlib').deflate);
const {unsigned: crc32} = require('buffer-crc32');

const signature = Buffer.from('89504e470d0a1a0a', 'hex');
const maxPixels = 64 * 1024 * 1024;

function checkSize(width, height, format) {
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
        width <= 0 || height <= 0 || width > Math.floor(maxPixels / height)) {
        throw new RangeError('Invalid ' + format + ' dimensions or image exceeds 64 megapixels');
    }
}

function readPng(data) {
    if (data.length < 45 || !data.subarray(0, 8).equals(signature) ||
        data.readUInt32BE(8) !== 13 || data.toString('latin1', 12, 16) !== 'IHDR') {
        throw new TypeError('Invalid PNG header');
    }
    const width = data.readUInt32BE(16);
    const height = data.readUInt32BE(20);
    checkSize(width, height, 'PNG');
    return {data, width, height};
}

function readRgba({data, width, height}) {
    if (!Buffer.isBuffer(data)) throw new TypeError('Expected a Buffer for RGBA8 data');
    checkSize(width, height, 'RGBA8');
    if (data.length !== width * height * 4) {
        throw new RangeError('RGBA8 data length must be width * height * 4');
    }
    return {data, width, height, rgba: {width, height}};
}

async function read(input, snapshot = false) {
    const bounded = input !== null && typeof input === 'object' &&
        !Buffer.isBuffer(input) && 'source' in input;
    const source = bounded ? input.source : input;
    const {left, top, right, bottom} = bounded ? input.boundingBox ?? {} : {};
    let image;
    if (typeof source === 'string') {
        image = readPng(await readFile(source));
    } else if (Buffer.isBuffer(source)) {
        image = readPng(source);
    } else if (source !== null && typeof source === 'object') {
        image = readRgba(source);
    } else {
        throw new TypeError('Expected a PNG path, PNG Buffer, RGBA8 image or {source, boundingBox}');
    }
    if (bounded) {
        if (![left, top, right, bottom].every(Number.isInteger) ||
            left < 0 || top < 0 || right < left || bottom < top || right >= image.width || bottom >= image.height) {
            throw new TypeError('Invalid boundingBox for this image');
        }
        image.box = {left, top, right, bottom};
        image.width = right - left + 1;
        image.height = bottom - top + 1;
    }
    if (snapshot && typeof source !== 'string') image.data = Buffer.from(image.data);
    return image;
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
