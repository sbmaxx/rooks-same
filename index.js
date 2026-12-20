'use strict';

const native = require('./lib/native');
const {read, DiffImage} = require('./lib/png');
const parseColor = require('parse-color');
const defaultTolerance = 2.3;
// Weak keys let prepared images be collected when callers release their handles.
const preparedReferences = new WeakMap();

function rgb(r, g, b) {
    if (![r, g, b].every(v => Number.isInteger(v) && v >= 0 && v <= 255)) {
        throw new TypeError('Expected 8-bit RGB components');
    }
    return r | (g << 8) | (b << 16);
}

function tolerance(value = defaultTolerance) {
    if (!Number.isFinite(value) || value < 0) throw new TypeError('Expected a non-negative tolerance');
    return value;
}

function colorChannels({R: r, G: g, B: b}) {
    if (![r, g, b].every(v => Number.isFinite(v) && v >= 0 && v <= 255)) {
        throw new TypeError('Expected RGB components between 0 and 255');
    }
    return {r, g, b};
}

function options(opts, drawReference) {
    const hasTolerance = Object.hasOwn(opts, 'tolerance');
    if (opts.strict && hasTolerance) {
        throw new TypeError('Unable to use "strict" and "tolerance" options together');
    }
    const configuredTolerance = hasTolerance ? opts.tolerance : defaultTolerance;
    const createDiffImage = drawReference || Boolean(opts.createDiffImage);
    const highlight = createDiffImage && opts.highlightColor
        ? rgb(...(parseColor(opts.highlightColor).rgb ?? []))
        : 0xff00ff;
    const caretWidth = Math.floor(opts.pixelRatio || 1);
    const clusterRadius = opts.clustersSize || 10;
    if (![caretWidth, clusterRadius].every(n => Number.isInteger(n) && n >= 0 && n <= 0xffffffff)) {
        throw new TypeError('Invalid pixelRatio or clustersSize');
    }
    return {
        createDiffImage, drawReference, highlight,
        tolerance: opts.strict || configuredTolerance === undefined ? 0 : tolerance(configuredTolerance),
        antialiasingTolerance: !Object.hasOwn(opts, 'ignoreAntialiasing') || opts.ignoreAntialiasing
            ? tolerance(opts.antialiasingTolerance ?? 0) : undefined,
        caretWidth: !Object.hasOwn(opts, 'ignoreCaret') || opts.ignoreCaret ? caretWidth : undefined,
        clusterRadius: opts.shouldCluster ? clusterRadius : undefined,
        stopOnFirstFail: Boolean(opts.stopOnFirstFail)
    };
}

function emptyBounds() {
    return {left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity};
}

async function compare(reference, current, opts, drawReference = false) {
    const config = options(opts, drawReference);
    const [a, b] = await Promise.all([preparedReferences.get(reference) ?? read(reference), read(current)]);
    const metaInfo = {refImg: {size: {width: a.width, height: a.height}}};
    const width = Math.max(a.width, b.width);
    const height = Math.max(a.height, b.height);

    if (!drawReference && !a.box && !b.box && Boolean(a.rgba) === Boolean(b.rgba) &&
        a.width === b.width && a.height === b.height &&
        (a.data ? a.data.equals(b.data) : native.preparedPixelsEqual(a.decoded, b.data))) {
        const diffBounds = emptyBounds();
        return {equal: true, metaInfo, diffBounds, diffClusters: [diffBounds], diffImage: null};
    }

    const {left = 0, top = 0} = a.box ?? {};
    if (!config.createDiffImage && (a.width !== b.width || a.height !== b.height)) {
        const diffBounds = {left, top, right: left + width - 1, bottom: top + height - 1};
        return {equal: false, metaInfo, diffBounds, diffClusters: [diffBounds]};
    }

    const result = await native.compare(a.decoded ?? a.data, b.data, {
        ...config, referenceBox: a.box, currentBox: b.box, referenceRgba: a.rgba, currentRgba: b.rgba
    });
    // With a diff image, coordinates are local to the new canvas. Otherwise
    // they are relative to the original, uncropped reference image.
    const translate = area => config.createDiffImage || !a.box ? area : {
        left: area.left + left, top: area.top + top,
        right: area.right + left, bottom: area.bottom + top
    };
    const diffBounds = result.bounds ? translate(result.bounds) : emptyBounds();
    const diffClusters = opts.shouldCluster ? result.clusters.map(translate) : [diffBounds];
    const response = {equal: result.differentPixels === 0, metaInfo, diffBounds, diffClusters};
    if (config.createDiffImage) {
        response.differentPixels = result.differentPixels;
        response.totalPixels = width * height;
        response.diffImage = result.pixels ? new DiffImage(width, height, result.pixels) : null;
    }
    return response;
}

function rooksSame(reference, current, opts) {
    return compare(reference, current, opts ?? {});
}

rooksSame.prepareReference = async input => {
    const source = await read(input, true);
    const decoded = await native.prepareReference(source.data, source.box, source.rgba);
    const reference = Object.freeze({});
    // A prepared RGBA8 image already owns the same bytes in Rust.
    preparedReferences.set(reference, {...source, data: source.rgba ? undefined : source.data, decoded});
    return reference;
};

rooksSame.compareBatch = async (reference, currents, opts) => {
    if (!Array.isArray(currents)) throw new TypeError('Expected an array of current images');
    const {concurrency = 4, ...compareOptions} = opts ?? {};
    if (!Number.isSafeInteger(concurrency) || concurrency < 1) {
        throw new TypeError('Expected concurrency to be a positive safe integer');
    }
    if (currents.length === 0) return [];

    const inputs = currents.slice();
    const prepared = preparedReferences.has(reference) ? reference : await rooksSame.prepareReference(reference);
    const results = new Array(inputs.length);
    let next = 0;
    let failure;
    await Promise.all(Array.from({length: Math.min(concurrency, inputs.length)}, async () => {
        while (!failure && next < inputs.length) {
            const index = next++;
            try {
                results[index] = await compare(prepared, inputs[index], compareOptions);
            } catch (cause) {
                failure ??= new Error(`Failed to compare current image at index ${index}`, {cause});
            }
        }
    }));
    if (failure) throw failure;
    return results;
};

rooksSame.getDiffArea = async (reference, current, opts) => {
    const result = await compare(reference, current, {...opts, createDiffImage: false});
    return result.equal ? null : result.diffBounds;
};

rooksSame.createDiff = async opts => {
    const {diffImage} = await compare(opts.reference, opts.current, opts, true);
    return opts.diff === undefined ? diffImage.createBuffer(opts.extension) : diffImage.save(opts.diff);
};

rooksSame.colors = (a, b, opts) => native.colors(
    colorChannels(a), colorChannels(b), tolerance(opts?.tolerance)
);

module.exports = rooksSame;
