pub(crate) fn copy_text(
    text: String,
    write: impl FnOnce(String) -> Result<(), String>,
    observe: impl FnOnce() -> Result<(), String>,
) -> Result<(), String> {
    write(text)?;
    if let Err(error) = observe() {
        log::warn!("Clipboard text was written, but the snapshot could not be refreshed: {error}");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::copy_text;

    #[test]
    fn user_given_a_busy_clipboard_reader_when_copying_then_receives_success_and_can_paste() {
        let mut pasteboard = String::new();
        let result = copy_text(
            "copied text".into(),
            |text| {
                pasteboard = text;
                Ok(())
            },
            || Err("Get text error, code = OSError(1418)".into()),
        );

        assert_eq!(pasteboard, "copied text");
        assert_eq!(result, Ok(()));
    }

    #[test]
    fn user_given_a_denied_clipboard_write_when_copying_then_receives_the_write_error() {
        let result = copy_text(
            "new text".into(),
            |_| Err("write denied".into()),
            || panic!("a failed write has no new snapshot"),
        );

        assert_eq!(result, Err("write denied".into()));
    }
}
