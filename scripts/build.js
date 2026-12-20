'use strict';

const {execFileSync} = require('node:child_process');
const {copyFileSync, mkdirSync} = require('node:fs');
const path = require('node:path');

const cwd = path.resolve(__dirname, '..');
const targets = {
    'aarch64-apple-darwin': 'darwin-arm64',
    'x86_64-apple-darwin': 'darwin-x64',
    'aarch64-unknown-linux-gnu': 'linux-arm64',
    'x86_64-unknown-linux-gnu': 'linux-x64'
};
const target = process.argv[2] || process.env.CARGO_BUILD_TARGET;
const platform = target ? targets[target] : process.platform + '-' + process.arch;
if (!Object.values(targets).includes(platform)) {
    throw new Error('Unsupported build target ' + (target ?? platform));
}
const output = execFileSync('cargo', [
    'build', '--locked', '--release', '--lib', ...(target ? ['--target', target] : []), '--message-format=json-render-diagnostics'
], {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], maxBuffer: 8 * 1024 * 1024});

const artifact = output.trim().split('\n').map(line => JSON.parse(line)).find(item =>
    item.reason === 'compiler-artifact' && item.target.name === 'rooks_same' &&
    item.target.crate_types.includes('cdylib')
);
const library = artifact?.filenames.find(file => /\.(dylib|so|dll)$/.test(file));
if (!library) throw new Error('Cargo did not produce the rooks_same native module');

mkdirSync(path.join(cwd, 'prebuilds'), {recursive: true});
copyFileSync(library, path.join(cwd, 'prebuilds', platform + '.node'));
