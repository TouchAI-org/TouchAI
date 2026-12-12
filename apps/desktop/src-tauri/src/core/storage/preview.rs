// Copyright (c) 2026. 千诚. Licensed under GPL v3.

use std::io::Cursor;

use base64::{engine::general_purpose::STANDARD, Engine as _};
use image::{DynamicImage, ImageFormat, ImageReader, Limits};

const PREVIEW_MAX_EDGE: u32 = 512;
const MAX_SOURCE_EDGE: u32 = 40_000;
const MAX_SOURCE_PIXELS: u64 = 40_000_000;
const MAX_DECODE_BYTES: u64 = 256 * 1024 * 1024;

pub(super) fn decode_original(bytes: &[u8]) -> Result<DynamicImage, String> {
    let (width, height) = image_reader(bytes)?
        .into_dimensions()
        .map_err(|_| "storage_io_failed".to_string())?;
    if width == 0
        || height == 0
        || u64::from(width).saturating_mul(u64::from(height)) > MAX_SOURCE_PIXELS
    {
        return Err("storage_invalid_path".into());
    }

    image_reader(bytes)?
        .decode()
        .map_err(|_| "storage_io_failed".to_string())
}

pub(super) fn image_preview_data_url(bytes: &[u8]) -> Result<String, String> {
    let image = decode_original(bytes)?;
    let preview = if image.width().max(image.height()) > PREVIEW_MAX_EDGE {
        image.thumbnail(PREVIEW_MAX_EDGE, PREVIEW_MAX_EDGE)
    } else {
        image
    };

    let mut encoded = Vec::new();
    preview
        .write_to(&mut Cursor::new(&mut encoded), ImageFormat::Png)
        .map_err(|_| "storage_io_failed".to_string())?;
    Ok(format!(
        "data:image/png;base64,{}",
        STANDARD.encode(encoded)
    ))
}

fn image_reader(bytes: &[u8]) -> Result<ImageReader<Cursor<&[u8]>>, String> {
    let mut reader = ImageReader::new(Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|_| "storage_io_failed".to_string())?;
    let mut limits = Limits::default();
    limits.max_image_width = Some(MAX_SOURCE_EDGE);
    limits.max_image_height = Some(MAX_SOURCE_EDGE);
    limits.max_alloc = Some(MAX_DECODE_BYTES);
    reader.limits(limits);
    Ok(reader)
}

#[cfg(test)]
mod tests {
    use super::*;
    use image::{DynamicImage, RgbaImage};

    fn png(width: u32, height: u32) -> Vec<u8> {
        let image = RgbaImage::from_fn(width, height, |x, y| {
            image::Rgba([(x % 251) as u8, (y % 241) as u8, ((x + y) % 239) as u8, 255])
        });
        let mut encoded = Vec::new();
        DynamicImage::ImageRgba8(image)
            .write_to(&mut Cursor::new(&mut encoded), ImageFormat::Png)
            .expect("fixture PNG");
        encoded
    }

    fn decode_data_url(data_url: &str) -> DynamicImage {
        let (_, encoded) = data_url.split_once(',').expect("data URL");
        image::load_from_memory(&STANDARD.decode(encoded).expect("base64 image")).expect("image")
    }

    #[test]
    fn user_given_a_large_generated_image_when_previewing_then_gets_a_bounded_image() {
        let preview = image_preview_data_url(&png(2048, 1024)).expect("preview");
        let decoded = decode_data_url(&preview);
        assert_eq!((decoded.width(), decoded.height()), (512, 256));
    }

    #[test]
    fn user_given_a_small_generated_image_when_previewing_then_keeps_its_dimensions() {
        let preview = image_preview_data_url(&png(100, 50)).expect("preview");
        let decoded = decode_data_url(&preview);
        assert_eq!((decoded.width(), decoded.height()), (100, 50));
    }

    #[test]
    fn user_given_corrupt_image_bytes_when_previewing_then_gets_an_error() {
        assert_eq!(
            image_preview_data_url(b"not an image"),
            Err("storage_io_failed".into())
        );
    }
}
