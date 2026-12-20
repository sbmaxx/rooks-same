# rooks-same

![Грач с розовым пикселем в клюве](./assets/logo.svg)

Пакет для сравнения PNG-скриншотов в Node.js. Поддерживает основной API [looks-same 10.0.1](https://github.com/gemini-testing/looks-same/tree/aa0be3758e68c4f7658cf609e3bf09b74e56884b). Декодирование PNG и сравнение выполняются в Rust через Node-API в пуле потоков libuv. JavaScript отвечает за работу с файлами и формирование PNG для отчёта.

## Установка

Пакет поддерживает macOS и Linux с glibc 2.34 или новее на x64 и arm64. Для установки достаточно Node.js 18.18 или новее и npm. Устанавливайте опубликованный релиз по точной версии:

```sh
npm install --ignore-scripts --save-dev --save-exact rooks-same@0.1.0 --registry=https://registry.npmjs.org
```

Для установки сборки из GitHub скачайте `.tgz` из артефакта `rooks-same-<SHA>` успешного запуска [CI](https://github.com/sbmaxx/rooks-same/actions/workflows/ci.yml):

```sh
npm install --ignore-scripts --save-dev /path/to/rooks-same-0.1.0.tgz
```

## Сборка из исходников

Нужны Node.js 18.18 или новее, npm, Rust от 1.88 с Cargo и системный линкер. Готовые бинарники хранятся вне Git.

```sh
npm ci
npm test
npm run test:types
npm run benchmark
```

В клоне репозитория `npm ci` собирает release-модуль в `prebuilds/<platform>-<arch>.node`. После изменения Rust-кода или установки с `--ignore-scripts` выполните `npm run build`. При кросс-сборке укажите цель, например `npm run build -- x86_64-unknown-linux-gnu`, и настройте соответствующий тулчейн и линкер.

Поместите четыре сборки для текущего коммита в `prebuilds/`, затем выполните:

```sh
npm run package
npm run test:package
```

Первая команда создаёт `dist/rooks-same-<version>.tgz`. Вторая устанавливает этот архив в пустой временный проект и проверяет сравнение двух скриншотов. Корневой манифест приватный.

## Пример для WebdriverIO

```js
const rooksSame = require('rooks-same');

it('проверяет кнопку оформления заказа', async () => {
    const current = Buffer.from(await browser.takeScreenshot(), 'base64');
    const result = await rooksSame('reference.png', current, {
        createDiffImage: true,
        ignoreCaret: false,
        antialiasingTolerance: 6
    });

    if (!result.equal) {
        await result.diffImage.save('diff.png');
        throw new Error(`Отличаются ${result.differentPixels} пикселей`);
    }
});
```

Входы можно передавать как путь, PNG в `Buffer` или `{source, boundingBox: {left, top, right, bottom}}`. Границы включительные. Для запуска из корня этого проекта вместо имени пакета используйте `require('./')`.

## Подготовленный эталон

Для серии сравнений один раз подготовьте эталон из пути, PNG-буфера или изображения с обрезкой:

```js
const reference = await rooksSame.prepareReference('reference.png');
const results = await Promise.all(screenshots.map(current =>
    rooksSame(reference, current, {createDiffImage: true})
));
```

Подготовка сохраняет снимок исходных байтов и декодирует его в фоновом потоке. Изменения файла или буфера после подготовки на результат не влияют. Параллельные сравнения используют одну декодированную копию. Она освобождается после завершения сравнений и сборки мусора подготовленного эталона.

Подготовленный эталон можно передать как первый аргумент сравнения, в `getDiffArea` или как `reference` в `createDiff`. Координаты и результаты совпадают с обычным вызовом. Для одинаковых PNG без обрезки сохраняется ранний выход с `diffImage: null` без счётчиков пикселей.

## API и ограничения

- `await rooksSame(reference, current, options)` возвращает `equal`, `metaInfo`, `diffBounds` и `diffClusters`. Побайтово одинаковые PNG без обрезки обрабатываются без распаковки. Как и в оригинале, при таком раннем выходе отсутствуют счётчики пикселей.
- `createDiffImage: true` добавляет к результату сравнения пикселей `differentPixels`, `totalPixels` и `diffImage`. При совпадении `diffImage` равен `null`. Изображение готово к чтению сразу, а `await diffImage.init()` поддерживается для совместимости. `getPixel(x, y)` возвращает цвет `{R, G, B}`. `getActualCoord(x, y)` возвращает `{x, y}` в локальных координатах итоговой картинки. `save(path)` и `createBuffer('png')` кодируют PNG по запросу.
- `await rooksSame.getDiffArea(reference, current, options)` возвращает границы различий либо `null`. Для обрезанных изображений координаты отсчитываются от начала эталона. При создании картинки различий координаты локальны для этой картинки.
- `await rooksSame.createDiff({reference, current, highlightColor: '#ff00ff'})` возвращает PNG. С параметром `diff` записывает его по заданному пути. В этом методе фон берётся из эталона, а в режиме `createDiffImage` из текущего снимка.
- `rooksSame.colors(a, b, {tolerance: 2.3})` синхронно сравнивает два цвета вида `{R, G, B}`. Каналы принимают целые и дробные значения от 0 до 255. При `tolerance: undefined` метод использует порог 2,3. Альфа-канал при сравнении игнорируется.
- При сравнении изображений по умолчанию порог CIEDE2000 равен 2,3, игнорируются каретка и сглаживание. Явное `ignoreCaret: undefined` или `ignoreAntialiasing: undefined` отключает соответствующий фильтр. При `tolerance: undefined` базовое сравнение RGB точное, фильтры применяются по настройкам. Для точного сравнения без фильтров передайте `{strict: true, ignoreCaret: false, ignoreAntialiasing: false}`. Режим `strict: true` несовместим с любым явно заданным `tolerance`, включая `undefined`.
- Поддерживаются `pixelRatio`, `antialiasingTolerance`, `shouldCluster`, `clustersSize` и `stopOnFirstFail`. Ранний выход по первому отличию работает без генерации изображения. Полные типы приведены в [index.d.ts](./index.d.ts).
- Отличия от `looks-same@10.0.1` включают рабочий `createBuffer('raw')` и `createDiff({extension: 'raw', ...})`, которые возвращают плотно упакованный RGBA8 без заголовка. При чтении проверяются формат PNG, размеры и границы обрезки. Поддерживаются статические PNG. Размер отдельного исходника и итогового полотна ограничен 67 108 864 пикселями для контроля памяти. При параллельных сравнениях учитывайте память двух декодированных изображений и результата, по 4 байта на пиксель.

## Замеры

`npm run benchmark` прогоняет семь сценариев с фиксированным начальным значением генератора. Можно передать свои файлы парами в порядке «эталон, текущий снимок».

```sh
npm run benchmark -- benchmark/fixtures/reference.png benchmark/fixtures/actual.png
```

Для каждой библиотеки выполняются 4 прогрева и 16 измерений на одних и тех же входах. Время включает получение результата из двух PNG-буферов и кодирование PNG-разницы при несовпадении. Захват через WebDriver, чтение файлов и подготовка пар выполняются за пределами замера. Таблица показывает медианы, суммарное ускорение вычисляется по суммам всех измерений. После замеров проверяется совпадение метаданных и байтов PNG. Синтетические Web Avg моделируют распределение отличий и содержат много повторяющихся цветов.

Локальные тесты используют установленный `looks-same` как эталон поведения. Эта зависимость требуется только для разработки. Для проверки исходников Rust выполняйте `cargo fmt --check` и `cargo clippy --locked --all-targets -- -D warnings`.

`node benchmark/reference.js` измеряет подготовку эталона и серии из 1, 10 и 100 сравнений с кодированием PNG различий. Он отдельно проверяет путь и уже прочитанные PNG-буферы, сверяет результаты и показывает пиковый RSS каждого режима.

## Происхождение

Генераторы и файлы в `benchmark/fixtures` взяты из [gemini-testing/looks-same](https://github.com/gemini-testing/looks-same/tree/aa0be3758e68c4f7658cf609e3bf09b74e56884b/benchmark). Правила сравнения цветов, сглаживания, каретки и кластеров адаптированы из того же проекта. См. [лицензию MIT](./LICENSE).
