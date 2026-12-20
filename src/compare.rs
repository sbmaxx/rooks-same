use crate::bounds::{Clusters, Rect};
use crate::color::ColorCache;
use crate::image::{pixel_count, Image};
use crate::simd;
use crate::{Comparison, Options};
use napi::Result;

#[cfg(test)]
#[path = "../benchmark/traversal.rs"]
mod benchmark;

fn brightness(p: u32) -> f64 {
    (p & 255) as f64 * 0.29889531
        + ((p >> 8) & 255) as f64 * 0.58662247
        + ((p >> 16) & 255) as f64 * 0.11448223
}

// For an extreme neighbor we only need the count of equally bright siblings.
// The initial test requires both a darker and a lighter neighbor.
fn antialiased<const EXTREME: bool>(
    a: &Image,
    b: &Image,
    x: usize,
    y: usize,
    tolerance: f64,
) -> bool {
    // The JS detector scans the full diff canvas, including neighbors just
    // beyond the smaller rectangle. Missing channels give NaN brightness.
    let light = |col, row| a.sample(col, row).map_or(f64::NAN, brightness);
    let center = light(x, y);
    let mut missing = false;
    let mut equal = 0;
    let (mut lo, mut hi) = (0.0, 0.0);
    let (mut dark, mut bright) = ((x, y), (x, y));
    for row in y.saturating_sub(1)..=(y + 1).min(a.height.max(b.height) - 1) {
        for col in x.saturating_sub(1)..=(x + 1).min(a.width.max(b.width) - 1) {
            if row == y && col == x {
                continue;
            }
            let delta = light(col, row) - center;
            if delta.abs() <= if EXTREME { tolerance } else { 0.0 } {
                equal += 1;
                if equal > 2 {
                    return false;
                }
            }
            if !EXTREME {
                missing |= delta.is_nan();
                if delta < lo {
                    lo = delta;
                    dark = (col, row);
                }
                if delta > hi {
                    hi = delta;
                    bright = (col, row);
                }
            }
        }
    }
    if EXTREME {
        return true;
    }
    let flat = |(col, row)| {
        !antialiased::<true>(a, b, col, row, tolerance)
            && !antialiased::<true>(b, a, col, row, tolerance)
    };
    hi > 0.0 && ((lo < 0.0 && flat(dark)) || ((lo < 0.0 || missing) && flat(bright)))
}

#[derive(Default)]
struct Caret(Option<Rect>);

impl Caret {
    // Only the first complete, vertical run of the configured width is ignored.
    fn contains(
        &mut self,
        a: &Image,
        b: &Image,
        x: usize,
        y: usize,
        width: usize,
        bounded: bool,
    ) -> bool {
        if let Some(area) = self.0 {
            return x >= area.left as usize
                && x <= area.right as usize
                && y <= area.bottom as usize;
        }
        // Only diff generation limits the scan to the common canvas.
        // For bounds-only comparisons, looks-same looks ahead in the source.
        if width == 0 || (bounded && width > a.width.min(b.width) - x) {
            return false;
        }
        let limit = if bounded {
            a.height.min(b.height)
        } else {
            a.source_height().max(b.source_height())
        };
        let mut bottom = y;
        'scan: for row in y..limit {
            for col in x..x.saturating_add(width) {
                if a.sample(col, row) == b.sample(col, row) {
                    if col != x {
                        return false;
                    }
                    break 'scan;
                }
            }
            bottom = row;
        }
        if bottom == y {
            return false;
        }
        self.0 = Some(Rect {
            left: x as u32,
            right: (x + width - 1) as u32,
            top: y as u32,
            bottom: bottom as u32,
        });
        true
    }
}

pub fn run(a: &Image, b: &Image, opts: &Options) -> Result<Comparison> {
    if has_matching_blocks(a, b) {
        run_inner::<true>(a, b, opts)
    } else {
        run_inner::<false>(a, b, opts)
    }
}

fn row_block(row: &[u8], x: usize) -> &[u8; simd::BYTES] {
    row[x * 4..].first_chunk().unwrap()
}

fn has_matching_blocks(a: &Image, b: &Image) -> bool {
    let width = a.width.min(b.width);
    if width < simd::PIXELS || !simd::supported() {
        return false;
    }
    let height = a.height.min(b.height);
    // Sample across the common rectangle so dense changes use the scalar loop.
    (0..4)
        .filter(|&i| {
            let x = i * (width - simd::PIXELS) / 3;
            let y = i * (height - 1) / 3;
            // SIMD support and both row lengths were checked above.
            unsafe { simd::equal_block(row_block(a.row(y), x), row_block(b.row(y), x)) }
        })
        .take(2)
        .count()
        == 2
}

fn run_inner<const SIMD: bool>(a: &Image, b: &Image, opts: &Options) -> Result<Comparison> {
    let (width, height) = (a.width.max(b.width), a.height.max(b.height));
    let (common_w, common_h) = (a.width.min(b.width), a.height.min(b.height));
    let count = pixel_count(width, height)?;
    let mut output = if opts.create_diff_image {
        Vec::with_capacity(count * 4)
    } else {
        Vec::new()
    };
    let mut colors = ColorCache::new(opts.tolerance);
    let mut caret = Caret::default();
    let mut bounds: Option<Rect> = None;
    let mut clusters = Clusters::default();
    let mut different_pixels = 0;

    'rows: for y in 0..height {
        let rows = (SIMD && y < common_h && common_w >= simd::PIXELS).then(|| (a.row(y), b.row(y)));
        let mut next_block = 0;
        let mut columns = 0..width;
        while let Some(x) = columns.next() {
            if x >= next_block && x + simd::PIXELS <= common_w {
                if let Some((a_row, b_row)) = rows {
                    next_block = x + simd::PIXELS;
                    let p = row_block(a_row, x);
                    let q = row_block(b_row, x);
                    // This path is selected only when the target supports SIMD.
                    if unsafe { simd::equal_block(p, q) } {
                        if opts.create_diff_image {
                            let start = output.len();
                            output.extend_from_slice(if opts.draw_reference { p } else { q });
                            for alpha in output[start + 3..].iter_mut().step_by(4) {
                                *alpha = 255;
                            }
                        }
                        columns.nth(simd::PIXELS - 2);
                        continue;
                    }
                }
            }
            if x < common_w && y < common_h {
                let p = a.rgb(x, y);
                let q = b.rgb(x, y);
                let matches = colors.matches(p, q)
                    || opts.antialiasing_tolerance.is_some_and(|t| {
                        antialiased::<false>(b, a, x, y, t) || antialiased::<false>(a, b, x, y, t)
                    })
                    || opts.caret_width.is_some_and(|w| {
                        caret.contains(a, b, x, y, w as usize, opts.create_diff_image)
                    });
                if matches {
                    if opts.create_diff_image {
                        let rgb = if opts.draw_reference { p } else { q };
                        output.extend_from_slice(&(rgb | 0xff00_0000).to_le_bytes());
                    }
                    continue;
                }
            }

            // Pixels outside either input also count as differences.
            let (x, y) = (x as u32, y as u32);
            different_pixels += 1;
            let point = Rect::point(x, y);
            bounds.get_or_insert(point).include(point);
            if let Some(radius) = opts.cluster_radius {
                clusters.add(x, y, radius);
            }
            if opts.create_diff_image {
                output.extend_from_slice(&(opts.highlight | 0xff00_0000).to_le_bytes());
            } else if opts.stop_on_first_fail {
                break 'rows;
            }
        }
    }

    let keep_image = opts.create_diff_image && (different_pixels > 0 || opts.draw_reference);
    Ok(Comparison {
        different_pixels,
        bounds,
        clusters: clusters.finish(),
        pixels: keep_image.then(|| output.into()),
    })
}
