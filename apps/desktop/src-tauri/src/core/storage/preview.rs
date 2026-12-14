// Copyright (c) 2026. 千诚. Licensed under GPL v3.

use std::io::Cursor;

use image::{DynamicImage, ImageFormat, ImageReader, Limits};

const PREVIEW_MAX_EDGE: u32 = 512;
const MAX_SOURCE_EDGE: u32 = 40_000;
const MAX_SOURCE_PIXELS: u64 = 40_000_000;
const MAX_DECODE_BYTES: u64 = 256 * 1024 * 1024;
pub(super) const MAX_PREVIEW_CACHE_BYTES: u64 = 8 * 1024 * 1024;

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

pub(super) fn image_preview_png(bytes: &[u8]) -> Result<Vec<u8>, String> {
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
    Ok(encoded)
}

pub(super) fn is_valid_preview(bytes: &[u8]) -> bool {
    if !matches!(image::guess_format(bytes), Ok(ImageFormat::Png)) {
        return false;
    }
    let Ok(reader) = image_reader(bytes) else {
        return false;
    };
    let Ok((width, height)) = reader.into_dimensions() else {
        return false;
    };
    if width == 0 || height == 0 || width.max(height) > PREVIEW_MAX_EDGE {
        return false;
    }
    image_reader(bytes)
        .and_then(|reader| {
            reader
                .decode()
                .map(|_| ())
                .map_err(|_| "storage_io_failed".to_string())
        })
        .is_ok()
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

    fn decode_preview(bytes: &[u8]) -> DynamicImage {
        image::load_from_memory(bytes).expect("preview image")
    }

    #[test]
    fn user_given_a_large_generated_image_when_previewing_then_gets_a_bounded_image() {
        let preview = image_preview_png(&png(2048, 1024)).expect("preview");
        let decoded = decode_preview(&preview);
        assert_eq!((decoded.width(), decoded.height()), (512, 256));
    }

    #[test]
    fn user_given_a_small_generated_image_when_previewing_then_keeps_its_dimensions() {
        let preview = image_preview_png(&png(100, 50)).expect("preview");
        let decoded = decode_preview(&preview);
        assert_eq!((decoded.width(), decoded.height()), (100, 50));
    }

    #[test]
    fn user_given_corrupt_image_bytes_when_previewing_then_gets_an_error() {
        assert_eq!(
            image_preview_png(b"not an image"),
            Err("storage_io_failed".into())
        );
    }

    #[test]
    fn user_given_cached_preview_bytes_when_validating_then_accepts_only_bounded_png_images() {
        let preview = image_preview_png(&png(2048, 1024)).expect("preview");
        assert!(is_valid_preview(&preview));
        assert!(!is_valid_preview(&[]));
        assert!(!is_valid_preview(b"not an image"));
        let mut truncated = preview.clone();
        truncated.truncate(preview.len() / 2);
        assert!(!is_valid_preview(&truncated));
        assert!(!is_valid_preview(&png(1024, 10)));
    }
}
