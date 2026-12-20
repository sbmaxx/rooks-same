import rooksSame = require('..');

async function checkScreenshot(png: Buffer, reference: string, opts: rooksSame.LooksSameOptions) {
    const result = await rooksSame(reference, png, {createDiffImage: true});
    if (!result.equal) {
        await result.diffImage.init();
        const {x, y} = result.diffImage.getActualCoord(0, 0);
        const pixel: rooksSame.Color = result.diffImage.getPixel(x, y);
        const bytes: Buffer = await result.diffImage.createBuffer('png');
        const ratio: number = result.differentPixels / result.totalPixels;
        await result.diffImage.save('diff.png');
        console.log(bytes.length, ratio, pixel);
    }
    const current = {source: png, boundingBox: {left: 0, top: 0, right: 3, bottom: 3}};
    const area: rooksSame.CoordBounds | null = await rooksSame.getDiffArea(reference, current, {
        ignoreCaret: undefined, ignoreAntialiasing: undefined, tolerance: undefined
    });
    const diff: Buffer = await rooksSame.createDiff({reference, current});
    const prepared: rooksSame.PreparedReference = await rooksSame.prepareReference(reference);
    const preparedDiff = await rooksSame(prepared, current, {createDiffImage: true});
    if (!preparedDiff.equal) await preparedDiff.diffImage.createBuffer();
    await rooksSame.getDiffArea(prepared, current);
    await rooksSame.createDiff({reference: prepared, current});
    const inputs = [png, current, reference] as const;
    const batch = await rooksSame.compareBatch(prepared, inputs, {concurrency: 2, createDiffImage: true});
    for (const entry of batch) {
        if (!entry.equal) await entry.diffImage.createBuffer('png');
    }
    const noDiff: rooksSame.LooksSameResult[] = await rooksSame.compareBatch(reference, inputs);
    const either: rooksSame.LooksSameResult<boolean>[] = await rooksSame.compareBatch(prepared, inputs, opts);
    const rgba: rooksSame.Rgba8Image = {data: Buffer.alloc(64), width: 4, height: 4};
    const rawReference = await rooksSame.prepareReference(rgba);
    const croppedRgba: rooksSame.BoundedImage = {...current, source: rgba};
    await rooksSame(rgba, png);
    await rooksSame.compareBatch(rawReference, [croppedRgba, rgba, png], {createDiffImage: true});
    await rooksSame.createDiff({reference: rgba, current: croppedRgba});
    console.log(noDiff.length, either.length);
    const basic = await rooksSame(reference, png, opts);
    return {area, diff, equal: basic.equal};
}
