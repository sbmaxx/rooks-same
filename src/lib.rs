mod bounds;
mod color;
mod compare;
mod image;
mod simd;

use bounds::Rect;
use image::{Dimensions, Image};
use napi::bindgen_prelude::{AsyncTask, Buffer, Either};
use napi::{Env, Result, Task};
use napi_derive::napi;
use std::sync::Arc;

#[napi(object)]
pub struct Options {
    pub reference_box: Option<Rect>,
    pub current_box: Option<Rect>,
    pub reference_rgba: Option<Dimensions>,
    pub current_rgba: Option<Dimensions>,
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
    rgba: Option<Dimensions>,
}

impl Task for PrepareTask {
    type Output = Image;
    type JsValue = PreparedImage;

    fn compute(&mut self) -> Result<Self::Output> {
        Image::from_input(std::mem::take(&mut self.input), self.rgba, self.crop)
    }

    fn resolve(&mut self, _: Env, output: Self::Output) -> Result<Self::JsValue> {
        Ok(PreparedImage {
            image: Arc::new(output),
        })
    }
}

#[napi]
pub fn prepare_reference(
    input: Buffer,
    crop: Option<Rect>,
    rgba: Option<Dimensions>,
) -> AsyncTask<PrepareTask> {
    AsyncTask::new(PrepareTask {
        input: input.to_vec(),
        crop,
        rgba,
    })
}

enum Reference {
    Buffer(Vec<u8>),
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
        let a: &Image = match &mut self.reference {
            Reference::Buffer(bytes) => {
                decoded = Image::from_input(
                    std::mem::take(bytes),
                    self.options.reference_rgba,
                    self.options.reference_box,
                )?;
                &decoded
            }
            Reference::Prepared(image) => image,
        };
        let b = Image::from_input(
            std::mem::take(&mut self.current),
            self.options.current_rgba,
            self.options.current_box,
        )?;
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
            Either::A(input) => Reference::Buffer(input.to_vec()),
            Either::B(prepared) => Reference::Prepared(Arc::clone(&prepared.image)),
        },
        current: current.to_vec(),
        options,
    })
}

#[napi]
pub fn prepared_pixels_equal(prepared: &PreparedImage, input: Buffer) -> bool {
    prepared.image.has_pixels(&input)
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
