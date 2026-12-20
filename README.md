# rooks-same

[Русская версия](./README.ru.md)

![A rook holding a pink pixel in its beak](./assets/logo.svg)

Compare PNG screenshots in Node.js using the core [looks-same 10.0.1](https://github.com/gemini-testing/looks-same/tree/aa0be3758e68c4f7658cf609e3bf09b74e56884b) API. Rust decodes and compares images through Node-API on the libuv worker pool. JavaScript handles file I/O and encodes diff PNGs for reports.

## Installation

Prebuilt binaries support macOS and Linux with glibc 2.34 or later on x64 and arm64. You need Node.js 18.18 or later and npm. To install the first npm release by exact version, run

```sh
npm install --ignore-scripts --save-dev --save-exact rooks-same@0.1.0 --registry=https://registry.npmjs.org
```

The first npm release supports PNG comparison. SIMD, `prepareReference()`, `compareBatch()`, and RGBA8 inputs are documented for the current GitHub build.

To install a GitHub build, download the `.tgz` from the `rooks-same-<SHA>` artifact of a successful [CI run](https://github.com/sbmaxx/rooks-same/actions/workflows/ci.yml).

```sh
npm install --ignore-scripts --save-dev /path/to/rooks-same-0.1.0.tgz
```

## Building from source

You need Node.js 18.18 or later, npm, Rust 1.88 or later with Cargo, and a system linker. Prebuilt binaries are distributed through CI artifacts.

```sh
npm ci
npm test
npm run test:types
npm run benchmark
```

In a source checkout, `npm ci` builds the release module at `prebuilds/<platform>-<arch>.node`. Run `npm run build` after changing Rust code or installing with `--ignore-scripts`. For cross-compilation, configure the target toolchain and linker, then pass the target, for example `npm run build -- x86_64-unknown-linux-gnu`.

Put all four binaries for the current commit in `prebuilds/`, then run

```sh
npm run package
npm run test:package
```

The first command creates `dist/rooks-same-<version>.tgz`. The second installs it in an empty temporary project and compares two screenshots. The root manifest is private.

## WebdriverIO example

```js
const rooksSame = require('rooks-same');

it('checks the checkout button', async () => {
    const current = Buffer.from(await browser.takeScreenshot(), 'base64');
    const result = await rooksSame('reference.png', current, {
        createDiffImage: true,
        ignoreCaret: false,
        antialiasingTolerance: 6
    });

    if (!result.equal) {
        await result.diffImage.save('diff.png');
        throw new Error(`${result.differentPixels} pixels differ`);
    }
});
```

Inputs can be file paths, PNG `Buffer` objects, or `{source, boundingBox: {left, top, right, bottom}}` objects. Bounding box edges are inclusive. To run examples from the source checkout, use `require('./')`.

## Decoded RGBA8 images

If you already have decoded pixels, pass the buffer and its dimensions.

```js
const current = {data: rgbaBuffer, width, height};
const result = await rooksSame('reference.png', current, {createDiffImage: true});
```

Store pixels as four bytes in R, G, B, A order, with rows packed top to bottom. The buffer length must be `width * height * 4`. Dimensions must be positive integers, with a limit of 67,108,864 pixels. A bare `Buffer` is interpreted as PNG. Comparisons ignore the alpha channel.

RGBA8 works on either side of a comparison and with `{source, boundingBox}`, `prepareReference()`, and `compareBatch()`. Keep the input buffer unchanged until the promise settles. Rust uses its own copy for background work. A prepared reference keeps its own pixel snapshot.

## Prepared references

For a series of comparisons, prepare the reference once from a file path, a PNG buffer, or an image with a bounding box.

```js
const reference = await rooksSame.prepareReference('reference.png');
const results = await rooksSame.compareBatch(reference, screenshots, {concurrency: 4, createDiffImage: true});
```

Preparation snapshots the source bytes and decodes the image on a worker thread. Subsequent comparisons use that snapshot even if the source file or buffer changes. Concurrent comparisons share a single decoded image. It is released once the comparisons finish and the prepared reference is garbage-collected.

Pass a prepared reference as the first argument to a comparison or `getDiffArea`, or as `reference` to `createDiff`. Coordinates and results match the corresponding call with an ordinary reference. Identical uncropped PNGs use the same fast path and return `diffImage: null` with the pixel counts omitted.

## Batch comparison

`compareBatch(reference, screenshots, options)` accepts an ordinary or prepared reference and returns results in input order. An ordinary reference is prepared once per batch. It accepts the options for a single comparison plus `concurrency`, a positive integer that defaults to 4. An empty input array returns `[]`.

If an input fails, the batch stops starting new comparisons and waits for active comparisons to finish before rejecting. The error message includes the zero-based input index, and `error.cause` contains the original error. With `createDiffImage: true`, the result array holds all diff images.

## API and limits

- `await rooksSame(reference, current, options)` returns `equal`, `metaInfo`, `diffBounds`, and `diffClusters`. Byte-identical uncropped PNGs take a fast path that skips decoding and omits the pixel counts, as in `looks-same`.
- `createDiffImage: true` adds `differentPixels`, `totalPixels`, and `diffImage` when the comparison reaches the pixels. When the images match, `diffImage` is `null`. Diff images are ready to read immediately and support `await diffImage.init()` for compatibility. `getPixel(x, y)` returns `{R, G, B}`. `getActualCoord(x, y)` returns `{x, y}` in local diff-image coordinates. `save(path)` and `createBuffer('png')` encode the PNG on demand.
- `await rooksSame.getDiffArea(reference, current, options)` returns the bounds of the differences or `null`. For cropped comparisons, the returned bounds are relative to the original reference image. Bounds returned with a generated diff image are local to that image.
- `await rooksSame.createDiff({reference, current, highlightColor: '#ff00ff'})` returns a PNG. Pass `diff` to write the PNG to that path. `createDiff` uses the reference as the background, while `createDiffImage` uses the current screenshot.
- `rooksSame.colors(a, b, {tolerance: 2.3})` synchronously compares two `{R, G, B}` colors. Channels accept integer and fractional values from 0 to 255. This method uses a threshold of 2.3 when `tolerance` is `undefined` and ignores alpha.
- Image comparisons use a CIEDE2000 threshold of 2.3 by default and ignore carets and antialiasing. Explicitly passing `ignoreCaret: undefined` or `ignoreAntialiasing: undefined` disables that filter. Explicitly passing `tolerance: undefined` selects exact RGB comparison before applying the configured filters. For exact comparison with both filters disabled, pass `{strict: true, ignoreCaret: false, ignoreAntialiasing: false}`. `strict: true` is incompatible with an explicit `tolerance`, including `undefined`.
- The API supports `pixelRatio`, `antialiasingTolerance`, `shouldCluster`, `clustersSize`, and `stopOnFirstFail`. The first-difference shortcut applies when diff image generation is off. See [index.d.ts](./index.d.ts) for the full types.
- `createBuffer('raw')` and `createDiff({extension: 'raw', ...})` return tightly packed RGBA8 without a header. The package validates the PNG format, dimensions, and crop bounds. It supports static PNGs and limits each input and the final canvas to 67,108,864 pixels. When running comparisons concurrently, budget four bytes per pixel for each of the two decoded inputs and the diff image.

## Benchmarks

Final run on December 20, 2026 for commit [`41e6bb4`](https://github.com/sbmaxx/rooks-same/tree/41e6bb4ae7fa502a00accfbfdedfa6e60b2718c1). Apple M1 Pro, macOS 15.1 arm64, Node.js 25.6.1, Rust 1.93.1, release build.

### Comparison with `looks-same@10.0.1`

| Scenario | looks-same median, ms | rooks-same median, ms | Speedup |
| --- | ---: | ---: | ---: |
| Web Avg Diff | 28.996 | 10.734 | 2.70× |
| Web Avg Success | 14.025 | 2.370 | 5.92× |
| Byte-identical PNGs | 0.004 | 0.004 | Fast path |
| 1% difference | 42.388 | 13.050 | 3.25× |
| 10% difference | 59.018 | 26.032 | 2.27× |
| Fully different screenshots | 111.806 | 36.384 | 3.07× |
| Button, original screenshot pair | 29.987 | 9.397 | 3.19× |

Across 112 measurements per library, total time fell from **4,688.1 ms to 1,582.4 ms (2.96×)**. In a separate run of the original screenshot pair, the median fell from **32.028 ms to 9.589 ms (3.34×)**. The metadata and encoded diff PNGs matched.

`npm run benchmark` runs all seven scenarios using a fixed generator seed. To benchmark a particular pair, pass the reference path followed by the current screenshot path.

```sh
npm run benchmark
npm run benchmark -- benchmark/fixtures/reference.png benchmark/fixtures/actual.png
```

Each library runs four warmups and 16 measurements per scenario on identical inputs. The timing includes comparison of the two PNG buffers and diff PNG encoding. WebDriver capture, file reads, and input preparation happen outside the timed section. The synthetic Web Avg scenarios model patterns of differences and contain many repeated colors.

### SIMD

`node benchmark/simd.js <path-to-installed-rooks-same-0.1.0>` measures traversal of already decoded images and end-to-end comparison against the published 0.1.0 release. Values are medians in milliseconds across 16 measurements after four warmups.

| Change | Diff image | Traversal, scalar → current | End to end, 0.1.0 → current |
| --- | --- | ---: | ---: |
| Small change | No | 2.916 → 0.154 | 5.350 → 3.111 |
| Small change | Yes | 2.562 → 0.404 | 10.763 → 8.657 |
| Every pixel differs | No | 2.827 → 2.823 | 6.056 → 5.904 |
| Every pixel differs | Yes | 3.209 → 3.194 | 10.136 → 9.652 |

The current implementation uses scalar traversal for the fully different frames in this benchmark. See the [results for issue #6](https://github.com/sbmaxx/rooks-same/issues/6#issuecomment-7892091208) for SSE2 measurements on Linux x64 and NEON on macOS arm64.

### Prepared references

`node benchmark/reference.js` measures the full series, including reference preparation and diff PNG encoding. The table shows medians from three separate processes per mode.

| Input | Comparisons | Preparation, ms | Total, ordinary → prepared, ms | Peak RSS, ordinary → prepared, MiB |
| --- | ---: | ---: | ---: | ---: |
| Paths | 1 | 1.50 | 11.81 → 12.78 | 68.30 → 65.80 |
| Paths | 10 | 1.55 | 100.09 → 90.97 | 126.72 → 110.55 |
| Paths | 100 | 1.49 | 967.61 → 841.91 | 214.13 → 199.52 |
| PNG buffers | 1 | 1.21 | 11.34 → 11.46 | 62.34 → 62.28 |
| PNG buffers | 10 | 1.26 | 100.93 → 86.98 | 114.86 → 108.88 |
| PNG buffers | 100 | 1.28 | 947.46 → 835.61 | 211.41 → 218.88 |

### Batch comparison

`node benchmark/batch.js` compares batches of 32 screenshots. The table shows medians from three separate processes per mode. The diff image mode retains all RGBA results. The benchmark encodes PNGs to check parity after measuring time and memory.

| Mode | Diff images | Time, ms | Screenshots/s | Peak RSS, MiB |
| --- | --- | ---: | ---: | ---: |
| Sequential | No | 125.24 | 255.51 | 72.39 |
| Batch, concurrency 1 | No | 90.78 | 352.51 | 64.06 |
| Batch, concurrency 2 | No | 47.64 | 671.72 | 67.39 |
| Batch, concurrency 4 | No | 25.96 | 1,232.64 | 75.94 |
| Sequential | Yes | 136.31 | 234.77 | 161.72 |
| Batch, concurrency 1 | Yes | 101.22 | 316.15 | 150.69 |
| Batch, concurrency 2 | Yes | 54.50 | 587.13 | 159.83 |
| Batch, concurrency 4 | Yes | 30.53 | 1,047.98 | 160.78 |

### RGBA8 inputs

`node benchmark/rgba.js` verifies identical results across four ways of processing the original pair. Timings include diff PNG encoding. The table shows medians across 16 measurements after four warmups.

| Input | Median, ms |
| --- | ---: |
| PNGs decoded in Rust | 9.407 |
| Already decoded RGBA8 | 7.465 |
| Both PNGs decoded with Sharp | 11.223 |
| Already decoded RGBA8 reference, current PNG decoded with Sharp | 10.195 |

Using decoded pixels reduced the time by about 21%. Including Sharp decoding made the full path slower than comparing the original PNGs directly.

Local tests use `looks-same` as the behavioral reference. It is a development dependency. To check the Rust source, run `cargo fmt --check` and `cargo clippy --locked --all-targets -- -D warnings`.

## Credits

The generators and files in `benchmark/fixtures` come from [gemini-testing/looks-same](https://github.com/gemini-testing/looks-same/tree/aa0be3758e68c4f7658cf609e3bf09b74e56884b/benchmark). Color comparison, antialiasing, caret detection, and clustering are adapted from the same project. See the [MIT license](./LICENSE).
