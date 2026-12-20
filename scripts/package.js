'use strict';

const {execFileSync} = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const {name, version, license, description, main, types, engines, dependencies, repository} = require('../package.json');

const root = path.resolve(__dirname, '..');
const destination = path.join(root, 'dist');
const staging = fs.mkdtempSync(path.join(os.tmpdir(), 'rooks-pack-'));
const platforms = ['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64'];

function copy(file) {
    fs.copyFileSync(path.join(root, file), path.join(staging, file));
}

try {
    fs.mkdirSync(destination, {recursive: true});
    fs.mkdirSync(path.join(staging, 'assets'));
    fs.mkdirSync(path.join(staging, 'lib'));
    fs.mkdirSync(path.join(staging, 'prebuilds'));
    for (const file of [main, types, 'lib/native.js', 'lib/png.js', 'assets/logo.svg', 'LICENSE', 'README.md', 'README.ru.md']) {
        copy(file);
    }
    for (const platform of platforms) {
        const file = 'prebuilds/' + platform + '.node';
        const source = path.join(root, file);
        if (!fs.existsSync(source)) throw new Error('Missing native module ' + file);
        const bytes = fs.readFileSync(source);
        const linux = platform.startsWith('linux');
        const arm = platform.endsWith('arm64');
        const magic = linux ? '7f454c46' : 'cffaedfe';
        const machine = linux ? (arm ? 183 : 62) : (arm ? 0x100000c : 0x1000007);
        const valid = linux
            ? bytes.length >= 64 && bytes[4] === 2 && bytes[5] === 1 &&
                bytes.readUInt16LE(16) === 3 && bytes.readUInt16LE(18) === machine
            : bytes.length >= 32 && bytes.readUInt32LE(4) === machine &&
                [6, 8].includes(bytes.readUInt32LE(12));
        if (!valid || bytes.subarray(0, 4).toString('hex') !== magic) {
            throw new Error('Unexpected binary architecture for ' + file);
        }
        fs.writeFileSync(path.join(staging, file), bytes);
    }
    // The distributed package has no install hooks or source build dependencies.
    const pkg = {
        name, version, license, description, main, types, engines, dependencies, repository,
        os: ['darwin', 'linux'], cpu: ['arm64', 'x64']
    };
    fs.writeFileSync(path.join(staging, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
    execFileSync('npm', ['pack', '--ignore-scripts', '--pack-destination', destination], {
        cwd: staging, stdio: 'inherit'
    });
} finally {
    fs.rmSync(staging, {recursive: true, force: true});
}
