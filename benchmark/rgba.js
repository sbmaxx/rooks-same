'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {performance} = require('node:perf_hooks');
const sharp = require('sharp');
const rooksSame = require('..');

const opts = {createDiffImage: true, ignoreCaret: false, antialiasingTolerance: 6};
const samples = 16;
const warmups = 4;

async function decode(png) {
    const {data, info: {width, height, channels}} = await sharp(png).ensureAlpha().raw().toBuffer({resolveWithObject: true});
    assert.equal(channels, 4);
    return {data, width, height};
}

async function compare(inputs) {
    const {diffImage, ...meta} = await rooksSame(...inputs, opts);
    return {meta, png: await diffImage.createBuffer('png')};
}

async function main() {
    const png = await Promise.all(['reference.png', 'actual.png'].map(file =>
        fs.readFile(path.join(__dirname, 'fixtures', file))));
    const rgba = await Promise.all(png.map(decode));
    const scenarios = [
        ['PNG inputs', () => png],
        ['RGBA8 inputs already decoded', () => rgba],
        ['Decode both PNGs externally', () => Promise.all(png.map(decode))],
        ['Reuse RGBA8 reference, decode current PNG externally', async () => [rgba[0], await decode(png[1])]]
    ];
    const timings = scenarios.map(() => []);
    let expected;
    for (let sample = -warmups; sample < samples; sample++) {
        for (let rotation = 0; rotation < scenarios.length; rotation++) {
            const index = (sample + warmups + rotation) % scenarios.length;
            const start = performance.now();
            const result = await compare(await scenarios[index][1]());
            if (sample >= 0) timings[index].push(performance.now() - start);
            expected ??= result;
            assert.deepEqual(result, expected);
        }
    }
    console.log(`${process.platform} ${process.arch} ${process.version}. ${warmups} warmups, ${samples} samples. Includes encoding the diff PNG.`);
    console.table(scenarios.map(([scenario], index) => {
        const times = timings[index].sort((a, b) => a - b);
        return {scenario, 'median ms': ((times[samples / 2 - 1] + times[samples / 2]) / 2).toFixed(3)};
    }));
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
