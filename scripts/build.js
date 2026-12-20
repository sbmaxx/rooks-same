'use strict';

const {execFileSync} = require('node:child_process');
const {copyFileSync} = require('node:fs');
const path = require('node:path');

const cwd = path.resolve(__dirname, '..');
const output = execFileSync('cargo', [
    'build', '--locked', '--release', '--lib', '--message-format=json-render-diagnostics'
], {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 8 * 1024 * 1024});

const artifact = output.trim().split('\n').map(line => JSON.parse(line)).find(item =>
    item.reason === 'compiler-artifact' && item.target.name === 'rooks_same' &&
    item.target.crate_types.includes('cdylib')
);
const library = artifact?.filenames.find(file => /\.(dylib|so|dll)$/.test(file));
if (!library) throw new Error('Cargo did not produce the rooks_same native module');

copyFileSync(library, path.join(cwd, 'rooks-same.node'));
