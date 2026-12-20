mod bounds;
mod color;
mod compare;
mod image;
mod simd;

use bounds::Rect;
use image::Image;
use napi::bindgen_prelude::{AsyncTask, Buffer, Either};
use napi::{Env, Result, Task};
use napi_derive::napi;
use std::sync::Arc;

#[napi(object)]
pub struct Options {
    pub reference_box: Option<Rect>,
    pub current_box: Option<Rect>,
    pub tolerance: f64,
    pub antialiasing_tolerance: Option<f64>,
    pub caret_width: Option<u32>,
    pub cluster_radius: Option<u32>,
    pub stop_on_first_fail: bool,
    pub create_diff_image: bool,
    pub draw_reference: bool,
    pub highlight: u32,
}

#[napi(object)]
pub struct Comparison {
    pub different_pixels: u32,
    pub bounds: Option<Rect>,
    pub clusters: Vec<Rect>,
    pub pixels: Option<Buffer>,
}

#[napi]
pub struct PreparedImage {
    image: Arc<Image>,
}

pub struct PrepareTask {
    input: Vec<u8>,
    crop: Option<Rect>,
}

impl Task for PrepareTask {
    type Output = Image;
    type JsValue = PreparedImage;

    fn compute(&mut self) -> Result<Self::Output> {
        Image::decode(&self.input, self.crop)
    }

    fn resolve(&mut self, _: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(PreparedImage {
            image: Arc::new(output),
        })
    }
}

#[napi]
pub fn prepare_reference(input: Buffer, crop: Option<Rect>) -> AsyncTask<PrepareTask> {
    AsyncTask::new(PrepareTask {
        input: input.to_vec(),
        crop,
    })
}

enum Reference {
    Png(Vec<u8>),
    Prepared(Arc<Image>),
}

pub struct CompareTask {
    reference: Reference,
    current: Vec<u8>,
    options: Options,
}

impl Task for CompareTask {
    type Output = Comparison;
    type JsValue = Comparison;

    fn compute(&mut self) -> Result<Self::Output> {
        let decoded;
        let a = match &self.reference {
            Reference::Png(bytes) => {
                decoded = Image::decode(bytes, self.options.reference_box)?;
                &decoded
            }
            Reference::Prepared(image) => image,
        };
        let b = Image::decode(&self.current, self.options.current_box)?;
        compare::run(a, &b, &self.options)
    }

    fn resolve(&mut self, _: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(output)
    }
}

#[napi]
pub fn compare(
    reference: Either<Buffer, &PreparedImage>,
    current: Buffer,
    options: Options,
) -> AsyncTask<CompareTask> {
    // JS may reuse a Buffer immediately after this call. Snapshot the compressed
    // inputs before moving the work off the Node thread.
    AsyncTask::new(CompareTask {
        reference: match reference {
            Either::A(input) => Reference::Png(input.to_vec()),
            Either::B(prepared) => Reference::Prepared(Arc::clone(&prepared.image)),
        },
        current: current.to_vec(),
        options,
    })
}

#[napi(object)]
pub struct Rgb {
    pub r: f64,
    pub g: f64,
    pub b: f64,
}

#[napi]
pub fn colors(a: Rgb, b: Rgb, tolerance: f64) -> bool {
    color::same_rgb([a.r, a.g, a.b], [b.r, b.g, b.b], tolerance)
}
