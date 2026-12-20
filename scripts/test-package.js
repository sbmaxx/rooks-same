'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {execFileSync} = require('node:child_process');
const {name, version} = require('../package.json');

async function testPackage() {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rooks-consumer-'));
    const archive = path.resolve(__dirname, '..', 'dist', name + '-' + version + '.tgz');
    try {
        fs.writeFileSync(path.join(dir, 'package.json'), '{}\n');
        execFileSync('npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund',
            '--registry=https://registry.npmjs.org', archive], {cwd: dir, stdio: 'inherit'});
        const installed = path.join(dir, 'node_modules', name);
        const pkg = require(path.join(installed, 'package.json'));
        assert.equal(pkg.version, version);
        assert.equal(pkg.scripts, undefined);
        assert.deepEqual(fs.readdirSync(path.join(installed, 'prebuilds')).sort(), [
            'darwin-arm64.node', 'darwin-x64.node', 'linux-arm64.node', 'linux-x64.node'
        ]);
        const api = require(installed);
        const files = ['reference.png', 'actual.png'].map(file =>
            path.resolve(__dirname, '..', 'benchmark', 'fixtures', file));
        const result = await api(...files, {createDiffImage: true, ignoreCaret: false, antialiasingTolerance: 6});
        assert.equal(result.equal, false);
        assert.equal(result.differentPixels, 56482);
        assert.deepEqual(result.diffBounds, {left: 48, top: 568, right: 847, bottom: 639});
        const png = await result.diffImage.createBuffer('png');
        assert.equal(png.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');
        assert.equal((await api(png, png)).equal, true);
        const diffPath = path.join(dir, 'diff.png');
        await result.diffImage.save(diffPath);
        assert.deepEqual(fs.readFileSync(diffPath), png);
        console.log('Verified', name, version, process.platform, process.arch, process.version);
    } finally {
        fs.rmSync(dir, {recursive: true, force: true});
    }
}

testPackage().catch(err => {
    console.error(err);
    process.exitCode = 1;
});
