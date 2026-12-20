'use strict';

const path = require('node:path');
const {existsSync} = require('node:fs');
const platform = process.platform + '-' + process.arch;
if (!['darwin-arm64', 'darwin-x64', 'linux-arm64', 'linux-x64'].includes(platform)) {
    throw new Error('Unsupported rooks-same platform: ' + platform + '. Supported: macOS and Linux (glibc), x64 and arm64.');
}
const addon = path.join(__dirname, '..', 'prebuilds', platform + '.node');
if (!existsSync(addon)) {
    throw new Error('No rooks-same binary for ' + platform + '. In a source checkout run npm run build.');
}

module.exports = require(addon);
