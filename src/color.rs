//! sRGB (D65) to CIELAB and CIEDE2000 with looks-same's CIE76 shortcuts.
//! The thresholds and coefficients must match the JS comparator near the JND.

fn lab([r, g, b]: [f64; 3]) -> [f64; 3] {
    fn linear(channel: f64) -> f64 {
        let v = channel / 255.0;
        100.0
            * if v > 0.04045 {
                ((v + 0.055) / 1.055).powf(2.4)
            } else {
                v / 12.92
            }
    }
    fn transform(v: f64) -> f64 {
        if v > 0.008856 {
            v.powf(1.0 / 3.0)
        } else {
            7.787 * v + 16.0 / 116.0
        }
    }
    let (r, g, b) = (linear(r), linear(g), linear(b));
    let x = transform((r * 0.4124 + g * 0.3576 + b * 0.1805) / 95.047);
    let y = transform((r * 0.2126 + g * 0.7152 + b * 0.0722) / 100.0);
    let z = transform((r * 0.0193 + g * 0.1192 + b * 0.9505) / 108.883);
    [116.0 * y - 16.0, 500.0 * (x - y), 200.0 * (y - z)]
}

fn chroma_ratio(c: f64) -> f64 {
    let c7 = c.powi(7);
    (c7 / (c7 + 25f64.powi(7))).sqrt()
}

fn hue(b: f64, a: f64) -> f64 {
    if a == 0.0 && b == 0.0 {
        return 0.0;
    }
    b.atan2(a).to_degrees().rem_euclid(360.0)
}

fn cos(degrees: f64) -> f64 {
    degrees.to_radians().cos()
}

pub fn same_rgb(first: [f64; 3], second: [f64; 3], tolerance: f64) -> bool {
    if first == second {
        return true;
    }
    if tolerance == 0.0 {
        return false;
    }
    same_lab(lab(first), lab(second), tolerance)
}

fn same_lab([l1, a1, b1]: [f64; 3], [l2, a2, b2]: [f64; 3], tolerance: f64) -> bool {
    let cie76 = ((l1 - l2).powi(2) + (a1 - a2).powi(2) + (b1 - b2).powi(2)).sqrt();
    if cie76 >= tolerance * 6.2 {
        return false;
    }
    if cie76 <= tolerance * 0.695 {
        return true;
    }

    let c1 = (a1 * a1 + b1 * b1).sqrt();
    let c2 = (a2 * a2 + b2 * b2).sqrt();
    let correction = 1.5 - 0.5 * chroma_ratio((c1 + c2) / 2.0);
    let a1p = a1 * correction;
    let a2p = a2 * correction;
    let c1p = (a1p * a1p + b1 * b1).sqrt();
    let c2p = (a2p * a2p + b2 * b2).sqrt();
    let c = (c1p + c2p) / 2.0;
    let h1 = hue(b1, a1p);
    let h2 = hue(b2, a2p);
    let mut dh = h2 - h1;
    let mut h = (h1 + h2) / 2.0;
    if c1 * c2 == 0.0 {
        dh = 0.0;
        h = h1 + h2;
    } else if dh.abs() > 180.0 {
        dh -= dh.signum() * 360.0;
        h += if h < 180.0 { 180.0 } else { -180.0 };
    }
    let t = 1.0 - 0.17 * cos(h - 30.0) + 0.24 * cos(2.0 * h) + 0.32 * cos(3.0 * h + 6.0)
        - 0.2 * cos(4.0 * h - 63.0);
    let rotation = 60.0 * (-((h - 275.0) / 25.0).powi(2)).exp();
    let rt = -2.0 * chroma_ratio(c) * rotation.to_radians().sin();
    let lightness = ((l1 + l2) / 2.0 - 50.0).powi(2);
    let dl = (l2 - l1) / (1.0 + 0.015 * lightness / (20.0 + lightness).sqrt());
    let dc = (c2p - c1p) / (1.0 + 0.045 * c);
    let hue_delta = 2.0 * (c1p * c2p).sqrt() * (dh.to_radians() / 2.0).sin();
    let normalized_hue = hue_delta / (1.0 + 0.015 * c * t);
    (dl * dl + dc * dc + normalized_hue * normalized_hue + rt * dc * normalized_hue).sqrt()
        < tolerance
}

// Cache only the color decision. Antialiasing and carets depend on position.
const SLOTS: usize = 4096;

fn unpack_rgb(rgb: u32) -> [f64; 3] {
    [
        (rgb & 255) as f64,
        ((rgb >> 8) & 255) as f64,
        ((rgb >> 16) & 255) as f64,
    ]
}

pub struct ColorCache {
    keys: Box<[u64]>,
    values: Box<[bool]>,
    tolerance: f64,
}

impl ColorCache {
    pub fn new(tolerance: f64) -> Self {
        Self {
            keys: vec![0; SLOTS].into_boxed_slice(),
            values: vec![false; SLOTS].into_boxed_slice(),
            tolerance,
        }
    }

    pub fn matches(&mut self, a: u32, b: u32) -> bool {
        if a == b {
            return true;
        }
        if self.tolerance == 0.0 {
            return false;
        }
        let key = (a as u64) << 24 | b as u64;
        let hash = a.wrapping_mul(2654435761) ^ b.wrapping_mul(2246822519);
        let slot = (hash >> (32 - SLOTS.ilog2())) as usize;
        if self.keys[slot] != key {
            self.keys[slot] = key;
            self.values[slot] = same_lab(lab(unpack_rgb(a)), lab(unpack_rgb(b)), self.tolerance);
        }
        self.values[slot]
    }
}
