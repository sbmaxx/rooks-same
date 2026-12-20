use crate::bounds::Rect;
use napi::{Error, Result};
use png::{ColorType, Decoder, Transformations};
use std::io::Cursor;

pub struct Image {
    pub width: usize,
    pub height: usize,
    stride: usize,
    offset: usize,
    pixels: Vec<u8>,
}

pub fn pixel_count(width: usize, height: usize) -> Result<usize> {
    // Limit both inputs and the combined canvas of differently shaped images.
    width
        .checked_mul(height)
        .filter(|&n| n > 0 && n <= 64 * 1024 * 1024)
        .ok_or_else(|| Error::from_reason("Image must contain between 1 and 67108864 pixels"))
}

impl Image {
    pub fn decode(bytes: &[u8], crop: Option<Rect>) -> Result<Self> {
        let mut decoder = Decoder::new(Cursor::new(bytes));
        decoder.set_transformations(Transformations::normalize_to_color8());
        let invalid = |e: png::DecodingError| Error::from_reason(format!("Invalid PNG: {e}"));
        let mut reader = decoder.read_info().map_err(invalid)?;
        let (w, h) = reader.info().size();
        let stride = w as usize;
        let count = pixel_count(stride, h as usize)?;
        let area = crop.unwrap_or(Rect {
            left: 0,
            top: 0,
            right: w - 1,
            bottom: h - 1,
        });
        if area.right >= w || area.bottom >= h || area.left > area.right || area.top > area.bottom {
            return Err(Error::from_reason("boundingBox is outside the PNG"));
        }
        let mut pixels = vec![0u8; count * 4];
        let frame = reader.next_frame(&mut pixels).map_err(invalid)?;
        if frame.width != w || frame.height != h {
            return Err(Error::from_reason("Partial PNG frames are unsupported"));
        }
        // Expand in reverse so a single allocation can hold either representation.
        let channels = match frame.color_type {
            ColorType::Rgba => 4,
            ColorType::Rgb => 3,
            ColorType::GrayscaleAlpha => 2,
            ColorType::Grayscale => 1,
            ColorType::Indexed => return Err(Error::from_reason("Missing PNG palette")),
        };
        if channels != 4 {
            for i in (0..count).rev() {
                let j = i * channels;
                let v = pixels[j];
                let rgba = match channels {
                    3 => [v, pixels[j + 1], pixels[j + 2], 255],
                    2 => [v, v, v, pixels[j + 1]],
                    _ => [v, v, v, 255],
                };
                pixels[4 * i..4 * i + 4].copy_from_slice(&rgba);
            }
        }
        Ok(Self {
            width: (area.right - area.left + 1) as usize,
            height: (area.bottom - area.top + 1) as usize,
            stride,
            offset: area.top as usize * stride + area.left as usize,
            pixels,
        })
    }

    pub fn source_height(&self) -> usize {
        self.pixels.len() / 4 / self.stride
    }

    #[inline]
    pub fn row(&self, y: usize) -> &[u8] {
        let start = (self.offset + y * self.stride) * 4;
        &self.pixels[start..start + self.width * 4]
    }

    // Match the flat indexing of Image.getPixel when a neighbor lies outside
    // the comparison rectangle. A missing pixel is never read out of bounds.
    #[inline]
    pub fn sample(&self, x: usize, y: usize) -> Option<u32> {
        let i = self.offset + y * self.stride + x;
        self.pixels
            .as_chunks::<4>()
            .0
            .get(i)
            .map(|p| u32::from_le_bytes(*p) & 0x00ff_ffff)
    }

    #[inline]
    pub fn rgb(&self, x: usize, y: usize) -> u32 {
        // looks-same compares RGB regardless of the alpha channel.
        let i = self.offset + y * self.stride + x;
        u32::from_le_bytes(self.pixels.as_chunks::<4>().0[i]) & 0x00ff_ffff
    }
}
