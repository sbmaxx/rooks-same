import rooksSame = require('..');

async function checkScreenshot(png: Buffer, reference: string, opts: rooksSame.LooksSameOptions) {
    const result = await rooksSame(reference, png, {createDiffImage: true});
    if (!result.equal) {
        const bytes: Buffer = await result.diffImage.createBuffer('png');
        const ratio: number = result.differentPixels / result.totalPixels;
        await result.diffImage.save('diff.png');
        console.log(bytes.length, ratio);
    }
    const current = {source: png, boundingBox: {left: 0, top: 0, right: 3, bottom: 3}};
    const area: rooksSame.CoordBounds | null = await rooksSame.getDiffArea(reference, current);
    const diff: Buffer = await rooksSame.createDiff({reference, current});
    const basic = await rooksSame(reference, png, opts);
    return {area, diff, equal: basic.equal};
}
