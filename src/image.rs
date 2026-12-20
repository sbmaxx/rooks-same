use crate::bounds::Rect;
use napi::{Error, Result};
use napi_derive::napi;
use png::{ColorType, Decoder, Transformations};
use std::io::Cursor;

pub struct Image {
    pub width: usize,
    pub height: usize,
    stride: usize,
    offset: usize,
    pixels: Vec<u8>,
}

#[napi(object)]
#[derive(Clone, Copy)]
pub struct Dimensions {
    pub width: f64,
    pub height: f64,
}

const MAX_PIXELS: usize = 64 * 1024 * 1024;

pub fn pixel_count(width: usize, height: usize) -> Result<usize> {
    // Limit both inputs and the combined canvas of differently shaped images.
    width
        .checked_mul(height)
        .filter(|&n| n > 0 && n <= MAX_PIXELS)
        .ok_or_else(|| Error::from_reason("Image must contain between 1 and 67108864 pixels"))
}

impl Image {
    pub fn from_input(
        bytes: Vec<u8>,
        rgba: Option<Dimensions>,
        crop: Option<Rect>,
    ) -> Result<Self> {
        if let Some(Dimensions { width, height }) = rgba {
            if ![width, height]
                .into_iter()
                .all(|n| (1.0..=MAX_PIXELS as f64).contains(&n) && n.fract() == 0.0)
            {
                return Err(Error::from_reason("Invalid RGBA8 dimensions"));
            }
            let (width, height) = (width as u32, height as u32);
            let stride = width as usize;
            let count = pixel_count(stride, height as usize)?;
            if count.checked_mul(4) != Some(bytes.len()) {
                return Err(Error::from_reason(
                    "RGBA8 data length must be width * height * 4",
                ));
            }
            return Ok(Self::with_crop(
                bytes,
                stride,
                viewport(width, height, crop)?,
            ));
        }
        Self::decode(&bytes, crop)
    }

    pub fn decode(bytes: &[u8], crop: Option<Rect>) -> Result<Self> {
        let mut decoder = Decoder::new(Cursor::new(bytes));
        decoder.set_transformations(Transformations::normalize_to_color8());
        let invalid = |e: png::DecodingError| Error::from_reason(format!("Invalid PNG: {e}"));
        let mut reader = decoder.read_info().map_err(invalid)?;
        let (w, h) = reader.info().size();
        let stride = w as usize;
        let count = pixel_count(stride, h as usize)?;
        let area = viewport(w, h, crop)?;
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
        Ok(Self::with_crop(pixels, stride, area))
    }

    fn with_crop(pixels: Vec<u8>, stride: usize, area: Rect) -> Self {
        Self {
            width: (area.right - area.left + 1) as usize,
            height: (area.bottom - area.top + 1) as usize,
            stride,
            offset: area.top as usize * stride + area.left as usize,
            pixels,
        }
    }

    pub fn has_pixels(&self, bytes: &[u8]) -> bool {
        self.pixels == bytes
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

fn viewport(width: u32, height: u32, crop: Option<Rect>) -> Result<Rect> {
    // Both callers validate the nonzero dimensions before computing inclusive bounds.
    let area = crop.unwrap_or(Rect {
        left: 0,
        top: 0,
        right: width - 1,
        bottom: height - 1,
    });
    if area.right >= width
        || area.bottom >= height
        || area.left > area.right
        || area.top > area.bottom
    {
        return Err(Error::from_reason("boundingBox is outside the image"));
    }
    Ok(area)
}
