// Copyright (c) 2026. 千诚. Licensed under GPL v3.

use std::collections::VecDeque;
#[cfg(windows)]
use std::fs::OpenOptions;
use std::io;
use std::process::Stdio;

use encoding_rs::{CoderResult, Decoder, UTF_8};
use tokio::io::AsyncReadExt;
#[cfg(windows)]
use tokio::net::windows::named_pipe::{NamedPipeServer, ServerOptions};
#[cfg(windows)]
type PipeReader = NamedPipeServer;
#[cfg(unix)]
type PipeReader = tokio::net::unix::pipe::Receiver;

const MAX_RETAINED_STREAM_BYTES: usize = 1024 * 1024;
const MAX_STREAM_BATCH_BYTES: usize = 8 * 1024;
const TRUNCATED_STREAM_MARKER: &str = "\n...[output truncated]...\n";
const PIPE_READ_BYTES: usize = 8 * 1024;

struct BoundedStreamOutput {
    head: String,
    tail: VecDeque<u8>,
    head_limit: usize,
    tail_limit: usize,
    truncated: bool,
}

impl BoundedStreamOutput {
    fn new(limit: usize) -> Self {
        Self {
            head: String::new(),
            tail: VecDeque::new(),
            head_limit: limit / 2,
            tail_limit: limit - limit / 2,
            truncated: false,
        }
    }

    fn push(&mut self, chunk: &str) {
        let mut remaining = chunk;
        if self.head.len() < self.head_limit {
            let available = self.head_limit - self.head.len();
            let split = chunk.floor_char_boundary(available);
            self.head.push_str(&chunk[..split]);
            remaining = &chunk[split..];
            if remaining.is_empty() {
                return;
            }
            self.tail_limit += self.head_limit - self.head.len();
            self.head_limit = self.head.len();
        }

        self.tail.extend(remaining.bytes());
        if self.tail.len() > self.tail_limit {
            let mut cut = self.tail.len() - self.tail_limit;
            while self.tail.get(cut).is_some_and(|byte| byte & 0xc0 == 0x80) {
                cut += 1;
            }
            self.tail.drain(..cut);
            self.truncated = true;
        }
    }

    fn is_empty(&self) -> bool {
        self.head.is_empty() && self.tail.is_empty()
    }

    fn finish(mut self) -> String {
        if self.truncated {
            self.head.push_str(TRUNCATED_STREAM_MARKER);
        }
        self.head
            .push_str(&String::from_utf8_lossy(self.tail.make_contiguous()));
        self.head
    }
}

struct OutputCapture {
    decoder: Decoder,
    decoded: String,
    retained: BoundedStreamOutput,
    pending: Option<BoundedStreamOutput>,
}

impl OutputCapture {
    fn new(streaming: bool) -> Self {
        Self {
            decoder: UTF_8.new_decoder_without_bom_handling(),
            decoded: String::new(),
            retained: BoundedStreamOutput::new(MAX_RETAINED_STREAM_BYTES),
            pending: streaming.then(|| BoundedStreamOutput::new(MAX_STREAM_BATCH_BYTES)),
        }
    }

    fn push(&mut self, bytes: &[u8], eof: bool) {
        self.decoded.clear();
        // encoding_rs writes into the available capacity without growing the String.
        self.decoded.reserve(bytes.len() * 3 + 4);
        let (result, consumed, _) = self.decoder.decode_to_string(bytes, &mut self.decoded, eof);
        debug_assert_eq!(result, CoderResult::InputEmpty);
        debug_assert_eq!(consumed, bytes.len());
        self.retained.push(&self.decoded);
        if let Some(pending) = &mut self.pending {
            pending.push(&self.decoded);
        }
    }
}

/// Tokio's Windows ChildStdout uses an uncancellable blocking read. Use an overlapped
/// reader so dropping it releases the pipe even if a descendant keeps its writer open.
pub struct ProcessOutput {
    reader: Option<PipeReader>,
    buffer: [u8; PIPE_READ_BYTES],
    capture: OutputCapture,
    lines_remaining: Option<usize>,
    line_limit_exceeded: bool,
}

impl ProcessOutput {
    pub async fn pipe(streaming: bool, line_limit: Option<usize>) -> io::Result<(Self, Stdio)> {
        #[cfg(windows)]
        let (reader, writer) = {
            let name = format!(r"\\.\pipe\TouchAI-command-{}", uuid::Uuid::new_v4());
            let reader = ServerOptions::new()
                .access_outbound(false)
                .first_pipe_instance(true)
                .max_instances(1)
                .in_buffer_size(64 * 1024)
                .create(&name)?;
            let writer = OpenOptions::new().write(true).open(&name)?;
            reader.connect().await?;
            (reader, Stdio::from(writer))
        };
        #[cfg(unix)]
        let (reader, writer) = {
            let (writer, reader) = tokio::net::unix::pipe::pipe()?;
            (reader, Stdio::from(writer.into_blocking_fd()?))
        };
        Ok((
            Self {
                reader: Some(reader),
                buffer: [0; PIPE_READ_BYTES],
                capture: OutputCapture::new(streaming),
                lines_remaining: line_limit,
                line_limit_exceeded: false,
            },
            writer,
        ))
    }

    pub fn is_open(&self) -> bool {
        self.reader.is_some()
    }

    pub fn line_limit_exceeded(&self) -> bool {
        self.line_limit_exceeded
    }

    pub async fn read(&mut self) -> Result<usize, String> {
        let Some(reader) = self.reader.as_mut() else {
            return Ok(0);
        };
        let read = reader
            .read(&mut self.buffer)
            .await
            .map_err(|error| format!("Failed to read command output: {error}"))?;
        let mut end = read;
        if let Some(remaining) = &mut self.lines_remaining {
            for (index, &byte) in self.buffer[..read].iter().enumerate() {
                // Stop on the first byte of an extra result, including when it
                // lands in the next read. Exactly the limit is not truncated.
                if *remaining == 0 {
                    end = index;
                    self.line_limit_exceeded = true;
                    break;
                }
                if byte == b'\n' {
                    *remaining -= 1;
                }
            }
        }
        self.capture.push(&self.buffer[..end], read == 0);
        if read == 0 {
            self.reader = None;
        }
        Ok(read)
    }

    pub fn has_pending_output(&self) -> bool {
        self.capture
            .pending
            .as_ref()
            .is_some_and(|pending| !pending.is_empty())
    }

    pub fn take_pending_output(&mut self) -> Option<String> {
        let pending = self.capture.pending.as_mut()?;
        (!pending.is_empty()).then(|| {
            std::mem::replace(pending, BoundedStreamOutput::new(MAX_STREAM_BATCH_BYTES)).finish()
        })
    }

    pub fn finish(self) -> String {
        let output = self.capture.retained.finish();
        let trimmed = output.trim();
        if self.line_limit_exceeded {
            format!("{trimmed}{}", TRUNCATED_STREAM_MARKER.trim_end())
        } else if trimmed.len() == output.len() {
            output
        } else {
            trimmed.to_owned()
        }
    }
}

pub fn combine_output(stdout: &str, stderr: &str) -> String {
    match (stdout.is_empty(), stderr.is_empty()) {
        (false, false) => format!("STDOUT:\n{stdout}\n\nSTDERR:\n{stderr}"),
        (false, true) => stdout.to_owned(),
        (true, false) => format!("STDERR:\n{stderr}"),
        (true, true) => String::new(),
    }
}

pub fn resolve_timeout_ms(timeout_ms: Option<u64>, default_ms: u64, max_ms: u64) -> Option<u64> {
    match timeout_ms {
        Some(0) => None,
        value => Some(value.unwrap_or(default_ms).clamp(1, max_ms)),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn user_keeps_multibyte_output_in_order_when_chunks_cross_the_head_boundary() {
        for character in ["中", "🙂"] {
            let prefix = "x".repeat(MAX_RETAINED_STREAM_BYTES / 2 - 1);
            let mut output = BoundedStreamOutput::new(MAX_RETAINED_STREAM_BYTES);
            output.push(&prefix);
            output.push(character);
            output.push("A");
            assert_eq!(output.finish(), format!("{prefix}{character}A"));
        }
    }

    #[test]
    fn user_keeps_output_order_when_multibyte_chunks_fill_the_retention_limit() {
        let prefix = "x".repeat(MAX_RETAINED_STREAM_BYTES / 2 - 1);
        let suffix = "A".repeat(MAX_RETAINED_STREAM_BYTES / 2 - 2);
        let mut output = BoundedStreamOutput::new(MAX_RETAINED_STREAM_BYTES);
        output.push(&prefix);
        output.push("中");
        output.push(&suffix);
        assert_eq!(output.finish(), format!("{prefix}中{suffix}"));
    }

    #[test]
    fn user_sees_complete_unicode_when_a_character_spans_several_reads() {
        let text = "多字节🙂收尾";
        let mut output = OutputCapture::new(true);
        for byte in text.as_bytes() {
            output.push(std::slice::from_ref(byte), false);
        }
        output.push(&[], true);
        assert_eq!(output.retained.finish(), text);
        assert_eq!(output.pending.expect("streamed output").finish(), text);
    }

    #[test]
    fn user_gets_separate_labels_when_both_output_streams_are_present() {
        assert_eq!(
            combine_output("hello", "world"),
            "STDOUT:\nhello\n\nSTDERR:\nworld"
        );
        assert_eq!(combine_output("hello", ""), "hello");
        assert_eq!(combine_output("", "error"), "STDERR:\nerror");
        assert_eq!(combine_output("", ""), "");
    }

    #[test]
    fn user_gets_the_requested_timeout_up_to_the_supported_limit() {
        assert_eq!(resolve_timeout_ms(Some(5000), 120000, 120000), Some(5000));
        assert_eq!(resolve_timeout_ms(None, 120000, 120000), Some(120000));
        assert_eq!(
            resolve_timeout_ms(Some(200000), 120000, 120000),
            Some(120000)
        );
        assert_eq!(resolve_timeout_ms(Some(0), 120000, 120000), None);
    }
}
