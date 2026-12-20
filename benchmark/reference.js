'use strict';

const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const {readFile} = require('node:fs/promises');
const path = require('node:path');
const {performance} = require('node:perf_hooks');
const rooksSame = require('..');

const fixtures = ['reference.png', 'actual.png'].map(file => path.join(__dirname, 'fixtures', file));
const options = {createDiffImage: true, ignoreCaret: false, antialiasingTolerance: 6};

async function series(inputType, mode, count) {
    const [reference, current] = inputType === 'paths' ? fixtures : await Promise.all(fixtures.map(file => readFile(file)));
    await rooksSame(reference, current, options);
    const start = performance.now();
    const prepared = mode === 'prepared' ? await rooksSame.prepareReference(reference) : reference;
    const preparation = performance.now() - start;
    let result;
    let png;
    for (let i = 0; i < count; i++) {
        result = await rooksSame(prepared, current, options);
        png = await result.diffImage.createBuffer('png');
    }
    const total = performance.now() - start;
    const {diffImage, ...meta} = result;
    const digest = createHash('sha256').update(png).digest('hex');
    return {preparation, total, peakMiB: process.resourceUsage().maxRSS / 1024, signature: {meta, digest}};
}

function median(samples, key) {
    return samples.map(sample => sample[key]).sort((a, b) => a - b)[1].toFixed(2);
}

function benchmark() {
    const rows = [];
    for (const inputType of ['paths', 'buffers']) {
        for (const count of [1, 10, 100]) {
            let signature;
            for (const mode of ['ordinary', 'prepared']) {
                const samples = Array.from({length: 3}, () => JSON.parse(execFileSync(process.execPath, [
                    __filename, inputType, mode, String(count)
                ], {encoding: 'utf8'})));
                for (const sample of samples) {
                    if (!signature) signature = sample.signature;
                    assert.deepEqual(sample.signature, signature);
                }
                rows.push({inputType, count, mode, 'prepare ms': mode === 'prepared' ? median(samples, 'preparation') : '—',
                    'total ms': median(samples, 'total'), 'peak RSS MiB': median(samples, 'peakMiB')});
            }
        }
    }
    console.log(`${process.platform} ${process.arch} ${process.version}. Median of three separate processes per series.`);
    console.table(rows);
}

if (process.argv.length > 2) {
    series(process.argv[2], process.argv[3], Number(process.argv[4]))
        .then(result => console.log(JSON.stringify(result)))
        .catch(error => { console.error(error); process.exitCode = 1; });
} else {
    benchmark();
}
