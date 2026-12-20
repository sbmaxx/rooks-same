/// <reference types="node" />

declare function rooksSame(
    reference: rooksSame.Input, current: rooksSame.Input,
    options: rooksSame.LooksSameOptions & {createDiffImage: true}
): Promise<rooksSame.LooksSameResult<true>>;
declare function rooksSame(
    reference: rooksSame.Input, current: rooksSame.Input,
    options?: rooksSame.LooksSameOptions & {createDiffImage?: false}
): Promise<rooksSame.LooksSameResult>;
declare function rooksSame(
    reference: rooksSame.Input, current: rooksSame.Input, options: rooksSame.LooksSameOptions
): Promise<rooksSame.LooksSameResult<boolean>>;

declare namespace rooksSame {
    interface CoordBounds {
        left: number;
        top: number;
        right: number;
        bottom: number;
    }

    interface BoundedImage {
        source: string | Buffer;
        boundingBox: CoordBounds;
    }

    type Input = string | Buffer | BoundedImage;

    interface DiffImage {
        readonly width: number;
        readonly height: number;
        save(path: string): Promise<void>;
        createBuffer(extension?: 'png' | 'raw'): Promise<Buffer>;
    }

    interface GetDiffAreaOptions {
        strict?: boolean;
        tolerance?: number;
        pixelRatio?: number;
        ignoreCaret?: boolean;
        ignoreAntialiasing?: boolean;
        antialiasingTolerance?: number;
        stopOnFirstFail?: boolean;
        shouldCluster?: boolean;
        clustersSize?: number;
    }

    interface LooksSameOptions extends GetDiffAreaOptions {
        createDiffImage?: boolean;
        highlightColor?: string;
    }

    interface LooksSameBaseResult {
        equal: boolean;
        metaInfo: {refImg: {size: {width: number; height: number}}};
        diffBounds: CoordBounds;
        diffClusters: CoordBounds[];
    }

    type LooksSameResult<WithDiff extends boolean = false> = LooksSameBaseResult & (
        WithDiff extends true ?
            | {equal: false; diffImage: DiffImage; differentPixels: number; totalPixels: number}
            | {equal: true; diffImage: null; differentPixels?: 0; totalPixels?: number}
        : {}
    );

    interface CreateDiffAsBufferOptions extends GetDiffAreaOptions {
        reference: Input;
        current: Input;
        highlightColor?: string;
        extension?: 'png' | 'raw';
    }

    interface CreateDiffOptions extends CreateDiffAsBufferOptions {
        diff: string;
    }

    interface Color {
        R: number;
        G: number;
        B: number;
    }

    function getDiffArea(reference: Input, current: Input, options?: GetDiffAreaOptions): Promise<CoordBounds | null>;
    function createDiff(options: CreateDiffOptions): Promise<void>;
    function createDiff(options: CreateDiffAsBufferOptions): Promise<Buffer>;
    function colors(first: Color, second: Color, options?: {tolerance?: number}): boolean;
}

export = rooksSame;
