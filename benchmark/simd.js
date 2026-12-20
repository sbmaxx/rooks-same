'use strict';

const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {performance} = require('node:perf_hooks');
const {PNG} = require('pngjs');
const current = require('..');

const options = {strict: true, ignoreCaret: false, ignoreAntialiasing: false};
const samples = 16;
const warmups = 4;

function scenarios(reference) {
    const {width, height, data} = PNG.sync.read(reference);
    const small = Buffer.from(data);
    const dense = Buffer.from(data);
    for (let i = 0; i < dense.length; i += 4) {
        dense[i] ^= 255;
        const x = (i / 4) % width;
        const y = Math.floor(i / 4 / width);
        if (x >= 32 && x < 112 && y >= 32 && y < 112) small[i] ^= 255;
    }
    return [small, dense].map(data => PNG.sync.write({width, height, data}));
}

async function compare(api, reference, current, createDiffImage) {
    const {diffImage, ...meta} = await api(reference, current, {...options, createDiffImage});
    return {meta, png: diffImage && await diffImage.createBuffer('png')};
}

async function measure(baseline, reference, input, createDiffImage) {
    const results = [[], []];
    const apis = [baseline, current];
    for (let sample = -warmups; sample < samples; sample++) {
        for (const index of sample % 2 ? [1, 0] : [0, 1]) {
            const start = performance.now();
            await compare(apis[index], reference, input, createDiffImage);
            if (sample >= 0) results[index].push(performance.now() - start);
        }
    }
    const actual = await compare(current, reference, input, createDiffImage);
    assert.deepEqual(actual, await compare(baseline, reference, input, createDiffImage));
    return results.map(times => {
        times.sort((a, b) => a - b);
        return ((times[samples / 2 - 1] + times[samples / 2]) / 2).toFixed(3);
    });
}

async function main() {
    assert(process.argv[2], 'Pass the module path for the baseline rooks-same@0.1.0');
    const baseline = require(path.resolve(process.argv[2]));
    const reference = await fs.readFile(path.join(__dirname, 'fixtures', 'reference.png'));
    const inputs = scenarios(reference);
    const names = ['small change', 'all pixels differ'];
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'rooks-simd-'));
    try {
        await Promise.all([reference, ...inputs].map((data, i) => fs.writeFile(path.join(dir, i + '.png'), data)));
        console.log(process.platform, process.arch, process.version, os.cpus()[0].model);
        execFileSync('cargo', ['test', '--locked', '--release', '--features', 'napi/dyn-symbols',
            '--lib', 'benchmark_traversal', '--', '--ignored', '--nocapture'], {
            env: {...process.env, ROOKS_SIMD_FIXTURES: dir}, stdio: 'inherit'
        });
        const rows = [];
        for (let i = 0; i < inputs.length; i++) {
            for (const createDiffImage of [false, true]) {
                const [before, after] = await measure(baseline, reference, inputs[i], createDiffImage);
                rows.push({case: names[i], diff: createDiffImage, 'baseline ms': before, 'SIMD ms': after});
            }
        }
        console.log(`End to end including PNG decoding and, when requested, encoding (${warmups} warmups, ${samples} samples)`);
        console.table(rows);
    } finally {
        await fs.rm(dir, {recursive: true, force: true});
    }
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
