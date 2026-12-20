'use strict';

const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const {readFile} = require('node:fs/promises');
const path = require('node:path');
const {performance} = require('node:perf_hooks');
const rooksSame = require('..');

const count = 32;
const fixture = file => readFile(path.join(__dirname, 'fixtures', file + '.png'));

async function series(concurrency, createDiffImage) {
    const [reference, current] = await Promise.all([fixture('reference'), fixture('actual')]);
    const screenshots = new Array(count).fill(current);
    const opts = {createDiffImage, ignoreCaret: false, antialiasingTolerance: 6};
    await rooksSame(reference, current, opts);
    const start = performance.now();
    let results;
    if (concurrency) {
        results = await rooksSame.compareBatch(reference, screenshots, {...opts, concurrency});
    } else {
        results = [];
        for (const screenshot of screenshots) results.push(await rooksSame(reference, screenshot, opts));
    }
    const ms = performance.now() - start;
    const rss = process.resourceUsage().maxRSS / 1024;
    const digest = createHash('sha256');
    for (const {diffImage, ...meta} of results) {
        digest.update(JSON.stringify(meta));
        if (diffImage) digest.update(await diffImage.createBuffer('png'));
    }
    return {ms, rss, signature: digest.digest('hex')};
}

function median(samples, key) {
    return samples.map(sample => sample[key]).sort((a, b) => a - b)[1];
}

function benchmark() {
    const rows = [];
    for (const diff of [false, true]) {
        let signature;
        for (const concurrency of [0, 1, 2, 4]) {
            const samples = Array.from({length: 3}, () => JSON.parse(execFileSync(process.execPath, [
                __filename, String(concurrency), String(diff)
            ], {encoding: 'utf8'})));
            for (const sample of samples) {
                signature ??= sample.signature;
                assert.equal(sample.signature, signature);
            }
            const ms = median(samples, 'ms');
            rows.push({mode: concurrency ? `batch ${concurrency}` : 'sequential', 'retained diff images': diff,
                ms: ms.toFixed(2), 'screenshots/s': (count * 1000 / ms).toFixed(2),
                'peak RSS MiB': median(samples, 'rss').toFixed(2)});
        }
    }
    console.log(`${process.platform} ${process.arch} ${process.version}. ${count} screenshots, median of three fresh processes.`);
    console.log('PNG encoding for parity verification takes place after measuring time and peak RSS.');
    console.table(rows);
}

if (process.argv.length > 2) {
    series(Number(process.argv[2]), process.argv[3] === 'true')
        .then(result => console.log(JSON.stringify(result)))
        .catch(error => { console.error(error); process.exitCode = 1; });
} else {
    benchmark();
}
