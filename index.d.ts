/// <reference types="node" />

declare function rooksSame(
    reference: rooksSame.Reference, current: rooksSame.Input,
    options: rooksSame.LooksSameOptions & {createDiffImage: true}
): Promise<rooksSame.LooksSameResult<true>>;
declare function rooksSame(
    reference: rooksSame.Reference, current: rooksSame.Input,
    options?: rooksSame.LooksSameOptions & {createDiffImage?: false}
): Promise<rooksSame.LooksSameResult>;
declare function rooksSame(
    reference: rooksSame.Reference, current: rooksSame.Input, options: rooksSame.LooksSameOptions
): Promise<rooksSame.LooksSameResult<boolean>>;

declare namespace rooksSame {
    interface CoordBounds {
        left: number;
        top: number;
        right: number;
        bottom: number;
    }

    interface Rgba8Image {
        data: Buffer;
        width: number;
        height: number;
    }

    interface BoundedImage {
        source: string | Buffer | Rgba8Image;
        boundingBox: CoordBounds;
    }

    type Input = string | Buffer | Rgba8Image | BoundedImage;

    const preparedReferenceBrand: unique symbol;
    interface PreparedReference {
        readonly [preparedReferenceBrand]: true;
    }
    type Reference = Input | PreparedReference;

    interface DiffImage {
        readonly width: number;
        readonly height: number;
        init(): Promise<void>;
        getActualCoord(x: number, y: number): {x: number; y: number};
        getPixel(x: number, y: number): Color;
        save(path: string): Promise<void>;
        createBuffer(extension?: 'png' | 'raw'): Promise<Buffer>;
    }

    interface GetDiffAreaOptions {
        strict?: boolean;
        tolerance?: number | undefined;
        pixelRatio?: number;
        ignoreCaret?: boolean | undefined;
        ignoreAntialiasing?: boolean | undefined;
        antialiasingTolerance?: number;
        stopOnFirstFail?: boolean;
        shouldCluster?: boolean;
        clustersSize?: number;
    }

    interface LooksSameOptions extends GetDiffAreaOptions {
        createDiffImage?: boolean;
        highlightColor?: string;
    }

    interface CompareBatchOptions extends LooksSameOptions {
        concurrency?: number;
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
        reference: Reference;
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

    function prepareReference(reference: Input): Promise<PreparedReference>;
    function compareBatch(
        reference: Reference, currents: readonly Input[], options: CompareBatchOptions & {createDiffImage: true}
    ): Promise<LooksSameResult<true>[]>;
    function compareBatch(
        reference: Reference, currents: readonly Input[], options?: CompareBatchOptions & {createDiffImage?: false}
    ): Promise<LooksSameResult[]>;
    function compareBatch(
        reference: Reference, currents: readonly Input[], options: CompareBatchOptions
    ): Promise<LooksSameResult<boolean>[]>;
    function getDiffArea(reference: Reference, current: Input, options?: GetDiffAreaOptions): Promise<CoordBounds | null>;
    function createDiff(options: CreateDiffOptions): Promise<void>;
    function createDiff(options: CreateDiffAsBufferOptions): Promise<Buffer>;
    function colors(first: Color, second: Color, options?: {tolerance?: number | undefined}): boolean;
}

export = rooksSame;
