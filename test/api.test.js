'use strict';

const {test} = require('node:test');
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {PNG} = require('pngjs');
const looksSame = require('looks-same');
const rooksSame = require('..');

const fixture = file => path.join(__dirname, '..', 'benchmark', 'fixtures', file + '.png');
const black = [0, 0, 0, 255];
const white = [255, 255, 255, 255];
const exact = {strict: true, ignoreCaret: false, ignoreAntialiasing: false};

function png(width, height, pixel = () => white, options = {}) {
    const data = Buffer.alloc(width * height * 4);
    for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) data.set(pixel(x, y), (y * width + x) * 4);
    }
    return PNG.sync.write({width, height, data}, options);
}

async function parity(a, b, opts) {
    const {diffImage: expected, ...baseline} = await looksSame(a, b, {...opts});
    const {diffImage: actual, ...result} = await rooksSame(a, b, Object.freeze({...opts}));
    assert.deepEqual(result, baseline);
    if (!expected) {
        assert.equal(actual, expected);
    } else {
        assert.equal(actual.width, expected.width);
        assert.equal(actual.height, expected.height);
        assert((await actual.createBuffer('png')).equals(await expected.createBuffer('png')));
    }
    return result;
}

test('WebdriverIO base64 screenshot and reference file match looks-same', async () => {
    const screenshot = await fs.readFile(fixture('actual'), 'base64');
    const actual = Buffer.from(screenshot, 'base64');
    const result = await parity(fixture('reference'), actual, {
        createDiffImage: true, ignoreCaret: false, antialiasingTolerance: 6
    });
    assert.equal(result.differentPixels, 56482);
    assert.deepEqual(result.diffBounds, {left: 48, top: 568, right: 847, bottom: 639});
});

test('real screenshots match looks-same across input formats and comparison modes', async t => {
    const files = [fixture('reference'), fixture('actual')];
    const buffers = await Promise.all(files.map(file => fs.readFile(file)));
    const box = {left: 32, top: 560, right: 863, bottom: 647};
    const cropped = [
        {source: files[0], boundingBox: {...box}},
        {source: buffers[1], boundingBox: {...box}}
    ];
    const filtered = {ignoreCaret: true, ignoreAntialiasing: true, antialiasingTolerance: 6};
    const clustered = {shouldCluster: true, clustersSize: 4, highlightColor: '#22aa55'};

    for (const [name, inputs, opts] of [
        ['files with default settings', files, {}],
        ['buffers with strict RGB and diff PNG', buffers, {...exact, createDiffImage: true}],
        ['buffers with both filters and diff PNG', buffers, {...filtered, createDiffImage: true}],
        ['inclusive crop with clusters and custom highlight', cropped, {...filtered, ...clustered, createDiffImage: true}],
        ['inclusive crop stopping at the first difference', cropped, {...exact, stopOnFirstFail: true}]
    ]) {
        await t.test(name, async () => {
            const result = await parity(...inputs, opts);
            assert.equal(result.equal, false);
            const area = await rooksSame.getDiffArea(...inputs, {...opts});
            assert.deepEqual(area, await looksSame.getDiffArea(...inputs, {...opts}));
            if (inputs === cropped && opts.createDiffImage) {
                assert.equal(result.totalPixels, (box.right - box.left + 1) * (box.bottom - box.top + 1));
                const {left, top, right, bottom} = result.diffBounds;
                assert.deepEqual(area, {
                    left: left + box.left, top: top + box.top, right: right + box.left, bottom: bottom + box.top
                });
            }
            if (opts.stopOnFirstFail) {
                assert.equal(area.left, area.right);
                assert.equal(area.top, area.bottom);
            }
        });
    }

    await t.test('createDiff produces identical PNG bytes from the full and cropped reference', async () => {
        for (const [reference, current] of [files, cropped]) {
            const opts = {reference, current, ...filtered, highlightColor: clustered.highlightColor};
            const expected = await looksSame.createDiff({...opts});
            const actual = await rooksSame.createDiff({...opts});
            assert(actual.equals(expected), 'createDiff PNG bytes differ');
        }
    });
});

test('both byte-identical and differently encoded equal PNGs', async () => {
    const a = png(20, 20);
    const b = png(20, 20, undefined, {deflateLevel: 0});
    assert(!a.equals(b));
    await parity(a, Buffer.from(a), {createDiffImage: true});
    await parity(a, b, {createDiffImage: true, shouldCluster: true});
    assert.equal(await rooksSame.getDiffArea(a, b), null);
});

test('SIMD blocks respect cropped rows, tails and alpha', async () => {
    const height = 4;
    for (const width of [7, 15, 16, 17, 31, 32, 33, 65]) {
        const reference = {
            source: png(width + 4, height + 1, (x, y) => [x - 1, y - 1, 21, 255]),
            boundingBox: {left: 1, top: 1, right: width, bottom: height}
        };
        for (const positions of [[], [0], [8, 15, 16, 31, width - 1]]) {
            const current = {
                source: png(width + 7, height + 2, (x, y) => [
                    x - 3, y - 2, y === 3 && positions.includes(x - 3) ? 92 : 21, 95
                ], {deflateLevel: 0}),
                boundingBox: {left: 3, top: 2, right: width + 2, bottom: height + 1}
            };
            const opts = {...exact, shouldCluster: true, clustersSize: 2};
            assert.equal((await parity(reference, current, {...opts, createDiffImage: true})).equal, !positions.length);
            await parity(reference, current, {...opts, stopOnFirstFail: true});
            const draw = {...opts, reference, current};
            const expected = await looksSame.createDiff({...draw});
            assert((await rooksSame.createDiff({...draw})).equals(expected));
            if (width === 33 && !positions.length) {
                const wider = {...current, boundingBox: {...current.boundingBox, right: width + 3}};
                await parity(reference, wider, {...opts, createDiffImage: true});
                await parity(reference, wider, opts);
            }
        }
    }
});

test('default tolerance, strict mode and alpha handling', async () => {
    const a = png(2, 1, () => [255, 0, 0, 255]);
    const b = png(2, 1, x => x ? [255, 0, 0, 0] : [254, 1, 1, 255]);
    assert((await parity(a, b, {})).equal);
    const result = await parity(a, b, {...exact, createDiffImage: true});
    assert.equal(result.differentPixels, 1);
    assert.equal((await rooksSame(a, b, {tolerance: 0})).equal, false);
});

test('undefined image tolerance compares RGB exactly while colors uses its default', async () => {
    const first = {R: 255, G: 0, B: 0};
    const second = {R: 254, G: 1, B: 1};
    const a = png(2, 1, () => [first.R, first.G, first.B, 255]);
    const b = png(2, 1, () => [second.R, second.G, second.B, 255]);
    const opts = {ignoreCaret: false, ignoreAntialiasing: false};
    assert.equal((await parity(a, b, opts)).equal, true);
    assert.equal((await parity(a, b, {...opts, tolerance: undefined})).equal, false);
    assert.deepEqual(await rooksSame.getDiffArea(a, b, {...opts, tolerance: undefined}),
        await looksSame.getDiffArea(a, b, {...opts, tolerance: undefined}));

    for (const compare of [rooksSame, looksSame]) {
        await assert.rejects(compare(a, b, {strict: true, tolerance: undefined}), TypeError);
        const colorOptions = {tolerance: undefined};
        assert.equal(compare.colors(first, second, colorOptions), true);
    }
    const frozen = Object.freeze({tolerance: undefined});
    assert.equal(rooksSame.colors(first, second, frozen), true);
    assert.equal(frozen.tolerance, undefined);
});

test('an explicitly undefined filter is disabled', async () => {
    const blank = png(12, 8);
    const caret = png(12, 8, (x, y) => x === 2 && y >= 1 ? black : white);
    const edge = png(12, 8, x => x < 6 ? black : white);
    const smoothEdge = png(12, 8, x => x === 5 ? [128, 128, 128, 255] : x < 6 ? black : white);

    assert.equal((await parity(blank, caret, {})).equal, true);
    assert.equal((await parity(blank, caret, {ignoreCaret: undefined})).equal, false);
    assert.equal((await parity(edge, smoothEdge, {ignoreCaret: false})).equal, true);
    assert.equal((await parity(edge, smoothEdge, {ignoreCaret: false, ignoreAntialiasing: undefined})).equal, false);
});

test('one caret is ignored, respecting pixelRatio and image boundaries', async () => {
    const a = png(12, 8);
    for (const width of [1, 2, 3]) {
        const caret = png(12, 8, (x, y) => x >= 2 && x < 2 + width && y >= 1 ? black : white);
        assert((await parity(a, caret, {pixelRatio: width})).equal);
        assert(!(await parity(a, caret, {ignoreCaret: false})).equal);
    }
    const two = png(12, 8, x => x === 1 || x === 9 ? black : white);
    assert(!(await parity(a, two, {createDiffImage: true})).equal);
});

test('antialiasing depends on neighbors, even for cached color pairs', async () => {
    const a = png(12, 8, x => x < 6 ? black : white);
    const b = png(12, 8, (x, y) => {
        if (x === 5 || (x === 1 && y === 4)) return [128, 128, 128, 255];
        return x < 6 ? black : white;
    });
    for (const ignoreAntialiasing of [true, false]) {
        const result = await parity(a, b, {ignoreCaret: false, ignoreAntialiasing, createDiffImage: true});
        assert.equal(result.differentPixels, ignoreAntialiasing ? 1 : 9);
    }
});

test('cropped coordinates, first failure and clusters', async () => {
    const a = {source: png(16, 10), boundingBox: {left: 2, top: 3, right: 13, bottom: 8}};
    const b = {
        source: png(12, 6, (x, y) => (x === 1 || x === 10) && y === 2 ? black : white),
        boundingBox: {left: 0, top: 0, right: 11, bottom: 5}
    };
    const opts = {...exact, shouldCluster: true, clustersSize: 2};
    const result = await parity(a, b, opts);
    assert.equal(result.diffClusters.length, 2);
    assert.deepEqual(await rooksSame.getDiffArea(a, b, {...opts, stopOnFirstFail: true}),
        {left: 3, top: 5, right: 3, bottom: 5});
    await parity(a, b, {...opts, stopOnFirstFail: true, createDiffImage: true});
    await parity(a, {source: b.source, boundingBox: {...b.boundingBox, right: 10}}, opts);
});

test('different sizes and custom highlight color', async () => {
    const a = png(3, 5);
    const b = png(5, 3);
    await parity(a, b, {});
    const result = await parity(a, b, {highlightColor: '#22aa55', createDiffImage: true});
    assert.equal(result.differentPixels, 16);
    assert.equal(result.totalPixels, 25);
});

test('createDiff draws the reference, comparison draws the current image', async () => {
    const reference = png(3, 1);
    const current = png(3, 1, x => x ? [254, 254, 254, 255] : black);
    const opts = {reference, current, highlightColor: 'red'};
    const pngDiff = await rooksSame.createDiff(opts);
    assert.deepEqual(pngDiff, await looksSame.createDiff({...opts}));
    const raw = await rooksSame.createDiff({...opts, extension: 'raw'});
    assert.deepEqual(raw, PNG.sync.read(pngDiff).data);
    assert.equal(raw[4], 255);
    const {diffImage} = await rooksSame(reference, current, {createDiffImage: true});
    assert.equal((await diffImage.createBuffer('raw'))[4], 254);
    assert.deepEqual(PNG.sync.read(await rooksSame.createDiff({reference, current: reference})).data,
        PNG.sync.read(reference).data);
});

test('a cropped diff image exposes RGB pixels and local coordinates', async () => {
    const a = {source: png(4, 3), boundingBox: {left: 1, top: 1, right: 3, bottom: 2}};
    const b = {source: png(4, 3, (x, y) => x === 2 && y === 1 ? black : white), boundingBox: {...a.boundingBox}};
    const opts = {...exact, createDiffImage: true, highlightColor: '#22aa55'};
    const {diffImage: expected} = await looksSame(a, b, {...opts});
    const {diffImage: actual} = await rooksSame(a, b, Object.freeze({...opts}));
    for (let i = 0; i < 2; i++) {
        assert.equal(await actual.init(), await expected.init());
        assert.deepEqual(actual.getActualCoord(1, 0), expected.getActualCoord(1, 0));
        assert.deepEqual(actual.getActualCoord(1, 0), {x: 1, y: 0});
        assert.deepEqual(actual.getPixel(1, 0), expected.getPixel(1, 0));
        assert.deepEqual(actual.getPixel(1, 0), {R: 34, G: 170, B: 85});
        assert.deepEqual(actual.getPixel(0, 0), expected.getPixel(0, 0));
    }
});

test('save and createDiff with a path write readable PNGs', async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rooks-same-'));
    t.after(() => fs.rm(dir, {recursive: true, force: true}));
    const file = path.join(dir, 'diff.png');
    const a = png(3, 2);
    const b = png(3, 2, () => black);
    const {diffImage} = await rooksSame(a, b, {...exact, createDiffImage: true});
    await diffImage.save(file);
    assert.deepEqual(await fs.readFile(file), await diffImage.createBuffer());
    await rooksSame.createDiff({reference: a, current: a, diff: file});
    assert((await rooksSame(a, file, exact)).equal);
});

test('color decisions agree at different thresholds', () => {
    let seed = 193;
    const byte = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) >>> 24;
    const near = v => Math.min(255, Math.max(0, v + (byte() % 25) - 12));
    for (let i = 0; i < 2048; i++) {
        const a = {R: byte(), G: byte(), B: byte()};
        const b = {R: near(a.R), G: near(a.G), B: near(a.B)};
        const tolerance = [0, 1, 2.3, 4, 10][i % 5];
        assert.equal(rooksSame.colors(a, b, {tolerance}), looksSame.colors(a, b, {tolerance}));
    }
});

test('fractional RGB channels preserve decisions around the default threshold', () => {
    const first = {R: 124.25, G: 43.5, B: 192.75};
    for (const [G, equal] of [[56.7, true], [56.8, false]]) {
        const second = {...first, G};
        assert.equal(rooksSame.colors(first, second, {tolerance: 2.3}), equal);
        for (const tolerance of [0, 2.29, 2.3, 2.31, undefined]) {
            assert.equal(rooksSame.colors(first, second, {tolerance}), looksSame.colors(first, second, {tolerance}));
        }
    }
    assert.equal(rooksSame.colors(first, first, {tolerance: 0}), true);
    assert.throws(() => rooksSame.colors(first, {...first, B: 255.1}), TypeError);
});

test('independent concurrent comparisons on mixed colors', async () => {
    const a = png(31, 29, (x, y) => [x * 7, y * 8, x ^ y, 255]);
    const b = png(31, 29, (x, y) => [x * 7 + y % 8, y * 8 + x % 5, x ^ y, 255]);
    await Promise.all(Array.from({length: 12}, (_, i) => parity(a, b, {
        tolerance: (i % 4) + 0.3, shouldCluster: true, clustersSize: 2,
        createDiffImage: Boolean(i % 2), ignoreCaret: i % 3 === 0, antialiasingTolerance: i
    })));
});

test('prepared references snapshot buffers and reuse cropped pixels across callers', async () => {
    const source = await fs.readFile(fixture('reference'));
    const original = Buffer.from(source);
    const current = await fs.readFile(fixture('actual'));
    const crop = {left: 31, top: 560, right: 863, bottom: 648};
    const preparing = rooksSame.prepareReference({source, boundingBox: crop});
    source.fill(0);
    const prepared = await preparing;
    const bounded = {source: original, boundingBox: crop};
    const results = await Promise.all([
        {createDiffImage: true, antialiasingTolerance: 6, shouldCluster: true},
        {...exact, stopOnFirstFail: true},
        {createDiffImage: true, highlightColor: '#22aa55'},
    ].map(async opts => {
        const screenshot = {source: current, boundingBox: {...crop}};
        const {diffImage: expected, ...baseline} = await rooksSame(bounded, screenshot, opts);
        const {diffImage, ...result} = await rooksSame(prepared, screenshot, opts);
        assert.deepEqual(result, baseline);
        if (expected) assert((await diffImage.createBuffer()).equals(await expected.createBuffer()));
        else assert.equal(diffImage, expected);
        return result.equal;
    }));
    assert.deepEqual(results, [false, false, false]);
    const screenshot = {source: current, boundingBox: crop};
    assert.deepEqual(await rooksSame.getDiffArea(prepared, screenshot, exact),
        await rooksSame.getDiffArea(bounded, screenshot, exact));
    assert((await rooksSame.createDiff({reference: prepared, current: screenshot, ...exact}))
        .equals(await rooksSame.createDiff({reference: bounded, current: screenshot, ...exact})));
});

test('a prepared file remains usable after deletion and preserves the byte-match response', async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rooks-reference-'));
    t.after(() => fs.rm(dir, {recursive: true, force: true}));
    const file = path.join(dir, 'reference.png');
    const a = png(17, 7);
    const b = png(17, 7, () => black);
    await fs.writeFile(file, a);
    const prepared = await rooksSame.prepareReference(file);
    await fs.rm(file);
    const opts = {createDiffImage: true, ...exact};
    const match = await rooksSame(prepared, a, opts);
    assert.deepEqual(match, await rooksSame(a, a, opts));
    assert.equal(match.diffImage, null);
    assert(!Object.hasOwn(match, 'differentPixels'));
    assert.equal((await rooksSame(prepared, b, opts)).differentPixels, 119);
    assert.equal(await rooksSame.getDiffArea(prepared, a, opts), null);
    await assert.rejects(rooksSame(a, prepared), TypeError);
    const corrupt = Buffer.from(a);
    corrupt[42] ^= 255;
    await assert.rejects(rooksSame.prepareReference(corrupt), /PNG/);
    assert.equal((await rooksSame(await rooksSame.prepareReference(a), b, opts)).differentPixels, 119);
});

test('prepared handles are collectible after asynchronous comparisons finish', () => {
    execFileSync(process.execPath, ['--expose-gc', '-e', `
        const assert = require('node:assert/strict');
        const {setImmediate: tick} = require('node:timers/promises');
        const rooksSame = require(process.argv[1]);
        (async () => {
            let prepared = await rooksSame.prepareReference(process.argv[2]);
            const weak = new WeakRef(prepared);
            const pending = rooksSame(prepared, process.argv[3], {createDiffImage: true});
            prepared = null;
            assert.equal((await pending).equal, false);
            for (let i = 0; i < 50; i++) {
                await tick();
                gc();
                if (!weak.deref()) return;
            }
            assert.fail('prepared handle is still reachable');
        })().catch(error => { console.error(error); process.exitCode = 1; });
    `, path.join(__dirname, '..'), fixture('reference'), fixture('actual')]);
});

test('batch comparison preserves order, duplicates and single-call results', async () => {
    const reference = png(17, 7);
    const bigger = png(18, 8, () => black);
    const dark = png(17, 7, (x, y) => x === 7 && y > 1 ? black : white);
    const box = {left: 2, top: 1, right: 12, bottom: 5};
    const inputs = [bigger, dark, reference, {source: dark, boundingBox: box}, dark];
    let reads = 0;
    const ordinary = {
        get source() { reads++; return reference; },
        boundingBox: {left: 0, top: 0, right: 16, bottom: 6}
    };
    const prepared = await rooksSame.prepareReference(ordinary);
    reads = 0;
    const opts = {...exact, createDiffImage: true, shouldCluster: true, highlightColor: 'red'};
    const series = await Promise.all([
        rooksSame.compareBatch(ordinary, inputs, {...opts, concurrency: 1}),
        rooksSame.compareBatch(prepared, inputs, {...opts, concurrency: 4})
    ]);
    assert.equal(reads, 1);
    for (const [i, input] of inputs.entries()) {
        const {diffImage, ...expected} = await rooksSame(ordinary, input, opts);
        for (const batch of series) {
            const {diffImage: image, ...actual} = batch[i];
            assert.deepEqual(actual, expected);
            if (diffImage) assert((await image.createBuffer()).equals(await diffImage.createBuffer()));
            else assert.equal(image, diffImage);
        }
    }
    assert.deepEqual(await rooksSame.compareBatch('unused.png', []), []);
    assert.deepEqual(await rooksSame.compareBatch(prepared, inputs, exact),
        await Promise.all(inputs.map(input => rooksSame(ordinary, input, exact))));
});

test('long batches start only a bounded number of current inputs', async () => {
    const base = png(128, 128);
    const prepared = await rooksSame.prepareReference(base);
    const started = [];
    const queue = Array.from({length: 80}, (_, index) => {
        const width = 129 + index;
        const source = png(width, 10, () => black);
        return {
            get source() { started.push(index); return source; },
            boundingBox: {left: 0, top: 0, right: width - 1, bottom: 9}
        };
    });
    const pending = rooksSame.compareBatch(prepared, queue, {concurrency: 2, ...exact, createDiffImage: true});
    assert.deepEqual(started, [0, 1]);
    const results = await pending;
    assert.equal(results.length, queue.length);
    assert.deepEqual(results.map(result => result.diffBounds.right), queue.map((_, index) => 128 + index));
    assert.deepEqual(started, queue.map((_, index) => index));
});

test('batch failure reports the index, stops the queue and allows another series', async () => {
    const a = png(16, 8);
    const b = png(16, 8, () => black);
    const prepared = await rooksSame.prepareReference(a);
    const box = {left: 0, top: 0, right: 15, bottom: 7};
    let laterStarted = false;
    const later = {get source() { laterStarted = true; return b; }, boundingBox: box};
    await assert.rejects(rooksSame.compareBatch(prepared, [b, Buffer.from('not PNG'), later], {concurrency: 2}), error => {
        assert.match(error.message, /index 1/);
        assert.match(error.cause.message, /PNG/);
        return true;
    });
    assert.equal(laterStarted, false);
    const corrupt = Buffer.from(a);
    corrupt[42] ^= 255;
    await assert.rejects(rooksSame.compareBatch(a, [b, corrupt], {concurrency: 1}), /index 1/);
    assert.equal((await rooksSame.compareBatch(prepared, [b], {...exact, createDiffImage: true}))[0].differentPixels, 128);
    for (const concurrency of [0, -1, 1.5, Infinity, Number.MAX_SAFE_INTEGER + 1, '2']) {
        await assert.rejects(rooksSame.compareBatch(a, [b], {concurrency}), /positive safe integer/);
    }
    await assert.rejects(rooksSame.compareBatch(a, b), /array/);
});

test('RGBA8 and PNG inputs produce the same results across comparison APIs', async () => {
    const [reference, current] = await Promise.all(['reference', 'actual'].map(name => fs.readFile(fixture(name))));
    const decoded = [reference, current].map(png => {
        const {data, width, height} = PNG.sync.read(png);
        return {data, width, height};
    });
    const [rawReference, rawCurrent] = decoded;
    const options = {createDiffImage: true, ignoreCaret: false, antialiasingTolerance: 6, shouldCluster: true};
    const encoded = async ({diffImage, ...meta}) => ({...meta, png: await diffImage.createBuffer()});
    const expected = await encoded(await rooksSame(reference, current, options));
    assert.equal(expected.differentPixels, 56482);
    for (const [a, b] of [[rawReference, current], [reference, rawCurrent], decoded]) {
        assert.deepEqual(await encoded(await rooksSame(a, b, options)), expected);
        assert.deepEqual(await rooksSame.getDiffArea(a, b, options), expected.diffBounds);
        assert((await rooksSame.createDiff({reference: a, current: b, ...options}))
            .equals(await rooksSame.createDiff({reference, current, ...options})));
    }

    const box = {left: 31, top: 560, right: 863, bottom: 648};
    const crop = source => ({source, boundingBox: {...box}});
    const cropped = await encoded(await rooksSame(crop(reference), crop(current), options));
    const prepared = await rooksSame.prepareReference(crop(rawReference));
    const results = await rooksSame.compareBatch(prepared, [crop(rawCurrent), crop(current)], options);
    for (const result of results) assert.deepEqual(await encoded(result), cropped);
    assert.deepEqual(await rooksSame.getDiffArea(prepared, crop(rawCurrent), options),
        await rooksSame.getDiffArea(crop(reference), crop(current), options));
});

test('RGBA8 byte matches account for format, dimensions, crops and alpha', async () => {
    const data = Buffer.from([255, 0, 0, 255, 255, 0, 0, 64]);
    const a = {data, width: 1, height: 2};
    const opts = {...exact, createDiffImage: true};
    const preparation = rooksSame.prepareReference(a);
    const same = {...a, data: Buffer.from(a.data)};
    data.fill(0);
    const prepared = await preparation;
    const identical = await rooksSame(prepared, same, opts);
    assert.equal(identical.equal, true);
    assert(!Object.hasOwn(identical, 'differentPixels'));
    assert.equal((await rooksSame(prepared, a, opts)).differentPixels, 2);

    const reshaped = {...same, width: 2, height: 1};
    assert.equal((await rooksSame(same, reshaped, opts)).equal, false);
    assert.equal((await rooksSame(prepared, reshaped, opts)).equal, false);
    assert.deepEqual(await rooksSame.getDiffArea(prepared, reshaped, opts),
        {left: 0, top: 0, right: 1, bottom: 1});

    const alphaOnly = {...same, data: Buffer.from([255, 0, 0, 0, 255, 0, 0, 255])};
    const equivalent = png(1, 2, () => [255, 0, 0, 255]);
    for (const input of [alphaOnly, equivalent]) {
        const compared = await rooksSame(prepared, input, opts);
        assert.equal(compared.equal, true);
        assert.equal(compared.differentPixels, 0);
        assert.equal(compared.totalPixels, 2);
    }
    const crop = boundingBox => ({source: same, boundingBox});
    const cropped = await rooksSame(crop({left: 0, top: 0, right: 0, bottom: 0}),
        crop({left: 0, top: 1, right: 0, bottom: 1}), opts);
    assert.equal(cropped.differentPixels, 0);
    assert.equal(cropped.totalPixels, 1);
});

test('invalid RGBA8 dimensions and buffers reject before comparison', async () => {
    const data = Buffer.alloc(4);
    const good = {data, width: 1, height: 1};
    for (const bad of [
        {...good, data: new Uint8Array(4)}, {...good, data: Buffer.alloc(5)},
        {...good, width: 0}, {...good, width: -1}, {...good, width: 1.5},
        {...good, height: Infinity}, {...good, width: 67108865},
        {...good, width: Number.MAX_SAFE_INTEGER, height: Number.MAX_SAFE_INTEGER}
    ]) await assert.rejects(rooksSame(good, bad), /RGBA8/);
    await assert.rejects(rooksSame.prepareReference({...good, height: 2}), /RGBA8 data length/);
    await assert.rejects(rooksSame.compareBatch(good, [good, {...good, width: 2}]), /index 1/);
    await assert.rejects(rooksSame(good, {
        source: good, boundingBox: {left: 0, top: 0, right: 1, bottom: 0}
    }), /boundingBox/);
    const native = require('../lib/native');
    await assert.rejects(native.prepareReference(data, undefined, {width: 1.5, height: 1}), /RGBA8 dimensions/);
    await assert.rejects(native.prepareReference(data, undefined, {width: 1, height: 2}), /RGBA8 data length/);
    assert((await rooksSame(good, good)).equal);
});

test('invalid inputs reject without affecting later requests', async () => {
    const a = png(2, 2);
    await assert.rejects(rooksSame(a, a, {strict: true, tolerance: 1}), TypeError);
    await assert.rejects(rooksSame(a, Buffer.from('not a png')), /PNG/);
    const corrupt = Buffer.from(a);
    corrupt[42] ^= 255;
    await assert.rejects(rooksSame(a, corrupt), /PNG/);
    await assert.rejects(rooksSame(a, {source: a, boundingBox: {left: 0, top: 0, right: 3, bottom: 0}}), TypeError);
    await assert.rejects(rooksSame(a, a, {tolerance: NaN}), TypeError);
    assert((await rooksSame(a, a)).equal);
});

test('matches edge detection for unequal sizes and cropped carets', async () => {
    let seed = 1987;
    const int = n => {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        return (seed >>> 8) % n;
    };
    const grayscale = () => {
        const value = int(4) * 85;
        return [value, value, value, 255];
    };
    for (const shape of ['same', 'different', 'crop']) {
        for (let i = 0; i < 120; i++) {
            const w = int(8) + 3;
            const h = int(10) + 4;
            const input = (source, left) => shape !== 'crop' ? source : {
                source, boundingBox: {left, top: 1, right: w - 2 + left, bottom: h - 2}
            };
            const a = input(png(w, h, grayscale), 0);
            const b = input(png(shape === 'different' ? w + 1 : w, h, grayscale), 1);
            await parity(a, b, {
                createDiffImage: shape === 'different' || i % 2 === 0,
                ignoreCaret: i % 3 === 0, ignoreAntialiasing: i % 5 !== 0,
                shouldCluster: i % 2 !== 0, clustersSize: 2, pixelRatio: 1 + i % 2
            });
        }
    }
});

test('grayscale, RGB and grayscale with alpha expand to the same RGB', async () => {
    const pixel = (x, y) => [x + y, x + y, x + y, 255];
    const reference = png(12, 12, pixel);
    for (const colorType of [0, 2, 4]) {
        const current = png(12, 12, pixel, {colorType});
        assert.equal(current[25], colorType);
        assert.equal((await parity(reference, current, exact)).equal, true);
    }
});
