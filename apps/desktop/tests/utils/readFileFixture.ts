export function createReadFileFixture(contents: string | Uint8Array, perRead = Infinity) {
    const bytes =
        typeof contents === 'string' ? new TextEncoder().encode(contents) : contents.slice();
    let offset = 0;
    let closed = false;

    return {
        size: bytes.length,
        get bytesRead() {
            return offset;
        },
        get closed() {
            return closed;
        },
        async read(buffer: Uint8Array) {
            if (closed) throw new Error('File is closed');
            const chunk = bytes.subarray(offset, offset + Math.min(buffer.length, perRead));
            buffer.set(chunk);
            offset += chunk.length;
            return chunk.length || null;
        },
        async close() {
            closed = true;
        },
    };
}
