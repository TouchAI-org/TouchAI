// Copyright (c) 2026. Qian Cheng. Licensed under GPL v3.

use super::{management::instances::Placement, InspectionResult};
use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum WidgetSize {
    SquareSmall,
    SquareMedium,
}
impl WidgetSize {
    pub fn pixels(self) -> u32 {
        match self {
            Self::SquareSmall => 240,
            Self::SquareMedium => 320,
        }
    }
}

pub fn widget_sizes(
    manifest: &Value,
    entry_id: &str,
    mode: &str,
) -> InspectionResult<Vec<WidgetSize>> {
    if mode != "desktop_widget" {
        return Ok(vec![]);
    }
    let value = manifest["contributes"]["entries"]
        .as_array()
        .and_then(|entries| entries.iter().find(|entry| entry["id"] == entry_id))
        .and_then(|entry| entry["modes"]["desktop_widget"].get("sizePresets"))
        .ok_or("INVALID_MANIFEST")?;
    serde_json::from_value(value.clone()).map_err(|_| "INVALID_MANIFEST")
}

pub fn initial_size(sizes: &[WidgetSize], placement: Option<&Placement>) -> (u32, u32) {
    if let Some(first) = sizes.first() {
        let size = placement
            .and_then(|p| {
                sizes
                    .iter()
                    .find(|size| p.width == size.pixels() && p.height == size.pixels())
            })
            .unwrap_or(first)
            .pixels();
        (size, size)
    } else {
        placement
            .map(|p| (p.width.max(420), p.height.max(240)))
            .unwrap_or((800, 600))
    }
}

#[derive(Debug, Clone, Copy)]
pub struct WorkArea {
    pub x: i32,
    pub y: i32,
    pub width: u32,
    pub height: u32,
    pub scale: f64,
}

pub fn visible_position(
    saved: Option<&Placement>,
    areas: &[WorkArea],
    outer: (u32, u32),
) -> Option<(i32, i32)> {
    let first = areas.first()?;
    let area = saved
        .and_then(|saved| {
            areas.iter().find(|area| {
                let x = (saved.x as f64 * area.scale).round();
                let y = (saved.y as f64 * area.scale).round();
                x >= f64::from(area.x)
                    && y >= f64::from(area.y)
                    && x < f64::from(area.x) + f64::from(area.width)
                    && y < f64::from(area.y) + f64::from(area.height)
            })
        })
        .unwrap_or(first);
    let x = saved
        .map(|saved| (saved.x as f64 * area.scale).round() as i64)
        .unwrap_or(i64::from(area.x));
    let y = saved
        .map(|saved| (saved.y as f64 * area.scale).round() as i64)
        .unwrap_or(i64::from(area.y));
    let max_x = i64::from(area.x) + i64::from(area.width.saturating_sub(outer.0));
    let max_y = i64::from(area.y) + i64::from(area.height.saturating_sub(outer.1));
    Some((
        x.clamp(i64::from(area.x), max_x) as i32,
        y.clamp(i64::from(area.y), max_y) as i32,
    ))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn user_given_a_widget_with_declared_sizes_when_opening_or_restoring_then_gets_only_a_registered_square_size(
    ) {
        let small = WidgetSize::SquareSmall;
        let medium = WidgetSize::SquareMedium;
        assert_eq!(initial_size(&[small, medium], None), (240, 240));
        assert_eq!(initial_size(&[medium], None), (320, 320));
        let saved = Placement {
            x: 10,
            y: 20,
            width: 320,
            height: 320,
        };
        assert_eq!(initial_size(&[small, medium], Some(&saved)), (320, 320));
        assert_eq!(initial_size(&[small], Some(&saved)), (240, 240));
        assert_eq!(
            initial_size(
                &[small, medium],
                Some(&Placement {
                    height: 400,
                    ..saved.clone()
                })
            ),
            (240, 240)
        );
        assert_eq!(initial_size(&[], None), (800, 600));
        assert_eq!(initial_size(&[], Some(&saved)), (420, 320));
    }

    #[test]
    fn user_given_changed_monitor_scales_when_restoring_then_native_controls_remain_inside_a_visible_physical_work_area(
    ) {
        let areas = [
            WorkArea {
                x: 0,
                y: 0,
                width: 1920,
                height: 1040,
                scale: 1.0,
            },
            WorkArea {
                x: -2560,
                y: 0,
                width: 2560,
                height: 1400,
                scale: 1.5,
            },
        ];
        let saved = Placement {
            x: -1200,
            y: 100,
            width: 320,
            height: 320,
        };
        assert_eq!(
            visible_position(Some(&saved), &areas, (480, 520)),
            Some((-1800, 150))
        );
        assert_eq!(
            visible_position(Some(&saved), &areas[..1], (320, 360)),
            Some((0, 100))
        );
        let outside = Placement {
            x: 4000,
            y: 4000,
            ..saved
        };
        assert_eq!(
            visible_position(Some(&outside), &areas[..1], (800, 600)),
            Some((1120, 440))
        );
        assert_eq!(visible_position(None, &[], (320, 320)), None);
    }
}
