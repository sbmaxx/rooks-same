'use strict';

// The seven scenarios use looks-same's generators and options (see README).
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {Bench, hrtimeNow} = require('tinybench');
const looksSame = require('looks-same');
const rooksSame = require('..');
const images = require('./image-generator');

const settings = {now: hrtimeNow, time: 0, warmupTime: 0, iterations: 16, warmupIterations: 4};
const options = {
    createDiffImage: true, strict: false, ignoreAntialiasing: true,
    ignoreCaret: false, tolerance: 2.3, antialiasingTolerance: 6
};

async function compare(fn, [reference, current]) {
    const {diffImage, ...meta} = await fn(reference, current, {...options});
    const png = meta.equal ? null : await diffImage.createBuffer('png');
    return {meta, png};
}

function scenarios(files) {
    if (files.length) {
        if (files.length % 2) throw new Error('Provide paths in pairs: reference.png actual.png');
        return Array.from({length: files.length / 2}, (_, i) => ({
            name: path.basename(files[2*i+1]), paths: files.slice(2*i, 2*i+2)
        }));
    }
    const fixed = diff => () => new images.FixedVisibleDiffAmountGenerator(1000, 1000, diff);
    return [
        {name: 'Web Avg Diff', generate: () => new images.WebAverageFailedGenerator()},
        {name: 'Web Avg Success', generate: () => new images.WebAverageSuccessGenerator()},
        {name: 'Identical PNG', generate: () => new images.ReferenceGenerator(1000, 1000)},
        {name: '1% diff', generate: fixed(0.01), fraction: 0.01},
        {name: '10% diff', generate: fixed(0.1), fraction: 0.1},
        {name: 'Full diff', generate: () => new images.ContrastToReferenceGenerator(1000, 1000)},
        {name: 'Button', paths: ['reference', 'actual'].map(name => path.join(__dirname, 'fixtures', name + '.png'))}
    ];
}

async function prepare({paths, generate}) {
    const count = settings.iterations + settings.warmupIterations;
    if (paths) {
        const pair = await Promise.all(paths.map(file => fs.readFile(file)));
        return Array(count).fill(pair);
    }
    // A separate pool per case keeps the 1% and 10% samples independent.
    const pairs = [];
    for (let i = 0; i < count; i++) {
        const current = generate();
        const reference = new images.ReferenceGenerator(current.width, current.height);
        pairs.push(await Promise.all([reference.toPngBuffer(), current.toPngBuffer()]));
    }
    return pairs;
}

async function main() {
    const cases = scenarios(process.argv.slice(2));
    const bench = new Bench(settings);
    let seed = 12345678;
    const random = Math.random;
    try {
        Math.random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
        for (const sample of cases) sample.pairs = await prepare(sample);
    } finally {
        Math.random = random;
    }

    for (const [i, sample] of cases.entries()) {
        for (const [label, fn] of [['looks-same', looksSame], ['rooks-same', rooksSame]]) {
            let index = 0;
            let input;
            bench.add(i + ' ' + sample.name + ' ' + label, async () => {
                await compare(fn, input);
            }, {beforeEach() { input = sample.pairs[index++]; }});
        }
    }
    await bench.run();
    for (const task of bench.tasks) {
        if (task.result.error) throw task.result.error;
        assert.equal(task.result.latency.samples.length, settings.iterations);
    }

    const rows = [];
    const totals = [0, 0];
    for (const [i, {name, pairs, fraction}] of cases.entries()) {
        for (const pair of new Set(pairs)) {
            const baseline = await compare(looksSame, pair);
            const native = await compare(rooksSame, pair);
            assert.deepEqual(native.meta, baseline.meta, name + ' metadata');
            assert(baseline.png ? baseline.png.equals(native.png) : native.png === null, name + ' PNG');
            if (fraction) {
                const {differentPixels, totalPixels} = baseline.meta;
                assert(Math.abs(differentPixels / totalPixels - fraction) < 0.002, name);
            }
        }
        const [js, rust] = totals.map((_, j) => {
            const {samples, p50} = bench.tasks[2*i+j].result.latency;
            totals[j] += samples.reduce((a, b) => a + b, 0);
            return p50;
        });
        rows.push({case: name, 'looks-same p50 ms': js.toFixed(3), 'rooks-same p50 ms': rust.toFixed(3),
            speedup: pairs[0][0].equals(pairs[0][1]) ? 'byte match' : (js/rust).toFixed(2) + 'x'});
    }
    console.table(rows);
    console.log('Verified metadata and PNG bytes. Total for %d comparisons per library: %s ms vs %s ms (%sx)',
        cases.length * settings.iterations, totals[0].toFixed(1), totals[1].toFixed(1),
        (totals[0] / totals[1]).toFixed(2));
}

main().catch(error => {
    console.error(error);
    process.exitCode = 1;
});
