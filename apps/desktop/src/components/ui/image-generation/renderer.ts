import type { ImageEffectProfile } from './effects';

interface RevealCell {
    x: number;
    y: number;
    start: number;
}

export interface RevealField {
    width: number;
    height: number;
    sampleWidth: number;
    sampleHeight: number;
    x: Float32Array;
    y: Float32Array;
    noise: Float32Array;
    nearestCell: Uint16Array;
    cells: RevealCell[];
    cellRadius: number;
}

const clamp = (value: number, minimum = 0, maximum = 1) =>
    Math.max(minimum, Math.min(maximum, value));
const smoothstep = (minimum: number, maximum: number, value: number) => {
    const amount = clamp((value - minimum) / (maximum - minimum));
    return amount * amount * (3 - 2 * amount);
};

function hash(x: number, y: number, seed: number) {
    let value = Math.imul(x | 0, 0x1f123bb5) ^ Math.imul(y | 0, 0x5f356495) ^ seed;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
}

function valueNoise(x: number, y: number, seed: number) {
    const left = Math.floor(x);
    const top = Math.floor(y);
    const u = smoothstep(0, 1, x - left);
    const v = smoothstep(0, 1, y - top);
    const topValue = hash(left, top, seed) * (1 - u) + hash(left + 1, top, seed) * u;
    const bottomValue = hash(left, top + 1, seed) * (1 - u) + hash(left + 1, top + 1, seed) * u;
    return topValue * (1 - v) + bottomValue * v;
}

function noiseField(x: number, y: number, width: number, height: number, seed: number) {
    const scale = Math.max(80, Math.min(width, height) * 0.28);
    const first = valueNoise((x / scale) * 4, (y / scale) * 4, seed);
    const second = valueNoise((x / scale) * 8, (y / scale) * 8, seed + 71);
    return first * 0.68 + second * 0.32;
}

export function createRevealField(
    width: number,
    height: number,
    seed: number,
    sampleDivisor = 2
): RevealField {
    const divisor = Math.max(1, sampleDivisor);
    const sampleWidth = Math.max(1, Math.ceil(width / divisor));
    const sampleHeight = Math.max(1, Math.ceil(height / divisor));
    const length = sampleWidth * sampleHeight;
    const x = new Float32Array(length);
    const y = new Float32Array(length);
    const noise = new Float32Array(length);
    const nearestCell = new Uint16Array(length);
    const cellColumns = Math.max(1, Math.ceil(width / Math.max(80, height / 5)));
    const cellRows = Math.max(1, Math.ceil(height / Math.max(80, height / 5)));
    const cells: RevealCell[] = [];
    let cellRadius = 0;

    for (let row = 0; row < cellRows; row++) {
        for (let column = 0; column < cellColumns; column++) {
            const cellWidth = width / cellColumns;
            const cellHeight = height / cellRows;
            cells.push({
                x: (column + 0.2 + hash(column, row, seed + 17) * 0.6) * cellWidth,
                y: (row + 0.2 + hash(column, row, seed + 31) * 0.6) * cellHeight,
                start: hash(column, row, seed + 43) * 0.55,
            });
            cellRadius = Math.max(cellRadius, Math.hypot(cellWidth, cellHeight));
        }
    }

    for (let row = 0; row < sampleHeight; row++) {
        for (let column = 0; column < sampleWidth; column++) {
            const index = row * sampleWidth + column;
            const pointX = ((column + 0.5) / sampleWidth) * width;
            const pointY = ((row + 0.5) / sampleHeight) * height;
            x[index] = pointX;
            y[index] = pointY;
            noise[index] = noiseField(pointX, pointY, width, height, seed);

            let closestIndex = 0;
            let closestDistance = Number.POSITIVE_INFINITY;
            for (let cellIndex = 0; cellIndex < cells.length; cellIndex++) {
                const cell = cells[cellIndex]!;
                const distance = (pointX - cell.x) ** 2 + (pointY - cell.y) ** 2;
                if (distance < closestDistance) {
                    closestDistance = distance;
                    closestIndex = cellIndex;
                }
            }
            nearestCell[index] = closestIndex;
        }
    }

    return {
        width,
        height,
        sampleWidth,
        sampleHeight,
        x,
        y,
        noise,
        nearestCell,
        cells,
        cellRadius,
    };
}

export function writeRevealMask(
    profile: ImageEffectProfile,
    field: RevealField,
    progress: number,
    time: number,
    output: Uint8ClampedArray
) {
    const amount = clamp(progress);
    const centerX = field.width / 2;
    const centerY = field.height / 2;
    const diagonal = Math.hypot(centerX, centerY);
    const softness = 4;

    for (let index = 0; index < field.x.length; index++) {
        const x = field.x[index]!;
        const y = field.y[index]!;
        const deltaX = x - centerX;
        const deltaY = y - centerY;
        const radius = Math.hypot(deltaX, deltaY) / diagonal;
        const noise = field.noise[index]!;
        let alpha = 0;

        switch (profile.reveal) {
            case 'fisheye': {
                const front = (1.3 * amount - 0.1) * diagonal;
                alpha =
                    1 - smoothstep(front - softness, front + softness, Math.hypot(deltaX, deltaY));
                break;
            }
            case 'halftone': {
                const pitch = profile.pitch;
                const localX = x - Math.floor(x / pitch) * pitch - pitch / 2;
                const localY = y - Math.floor(y / pitch) * pitch - pitch / 2;
                const dotRadius = (pitch / 2) * clamp(amount * 2);
                const dots =
                    1 -
                    smoothstep(
                        dotRadius - softness,
                        dotRadius + softness,
                        Math.hypot(localX, localY)
                    );
                alpha = Math.max(dots, smoothstep(0.46, 0.6, amount));
                break;
            }
            case 'unzip': {
                const wave = 22 * Math.sin(x / 44 - 1.8 * time) * (1 - amount);
                const front = amount * (field.height / 2 + 30);
                alpha =
                    1 -
                    smoothstep(front - softness, front + softness, Math.abs(y - centerY - wave));
                break;
            }
            case 'denoise':
                alpha = smoothstep(0, 0.08, amount);
                break;
            case 'spiral': {
                const angle = (Math.atan2(deltaY, deltaX) + Math.PI) / (2 * Math.PI);
                const key = 0.72 * radius + 0.28 * angle;
                const threshold = 1.12 * amount - 0.06;
                alpha = 1 - smoothstep(threshold - 0.03, threshold + 0.03, key);
                break;
            }
            case 'dissolve': {
                const threshold = 1.3 * amount - 0.15;
                alpha = 1 - smoothstep(threshold - 0.03, threshold + 0.03, noise);
                break;
            }
            case 'interference': {
                const qx = (x - centerX) / profile.noiseScale;
                const qy = (y - centerY) / profile.noiseScale;
                const wave =
                    (Math.sin(2.6 * qx + 0.9 * time) +
                        Math.sin(3.1 * qy - 1.1 * time) +
                        Math.sin(2.2 * (qx + qy) + 0.7 * time) +
                        Math.sin(4.4 * radius - 1.5 * time)) /
                        8 +
                    0.5;
                const threshold = 1.25 * amount - 0.1;
                alpha = 1 - smoothstep(threshold - 0.03, threshold + 0.03, wave);
                break;
            }
            case 'stream': {
                const front = field.height * (1.22 * amount - 0.06);
                alpha = 1 - smoothstep(front - softness, front + softness, y);
                break;
            }
            case 'cell-bloom': {
                const cell = field.cells[field.nearestCell[index]!]!;
                const localProgress = clamp((amount - cell.start) / (1 - cell.start));
                const front = localProgress * field.cellRadius;
                alpha =
                    1 -
                    smoothstep(
                        front - softness,
                        front + softness,
                        Math.hypot(x - cell.x, y - cell.y)
                    );
                break;
            }
        }

        const offset = index * 4;
        output[offset] = 255;
        output[offset + 1] = 255;
        output[offset + 2] = 255;
        output[offset + 3] = Math.round(clamp(alpha) * 255);
    }
}

function sampleIndex(field: RevealField, x: number, y: number) {
    const column = clamp(
        Math.floor((x / field.width) * field.sampleWidth),
        0,
        field.sampleWidth - 1
    );
    const row = clamp(
        Math.floor((y / field.height) * field.sampleHeight),
        0,
        field.sampleHeight - 1
    );
    return (row * field.sampleWidth + column) * 4;
}

function sampleColor(
    source: Uint8ClampedArray,
    field: RevealField,
    x: number,
    y: number,
    channel: number
) {
    return source[sampleIndex(field, x, y) + channel] ?? 0;
}

const shockwaveStops = [
    [80, 140, 255],
    [160, 110, 255],
    [255, 110, 180],
    [255, 190, 140],
];

export function writeRevealFrame(
    profile: ImageEffectProfile,
    field: RevealField,
    progress: number,
    time: number,
    source: Uint8ClampedArray,
    mask: Uint8ClampedArray,
    output: Uint8ClampedArray
) {
    const amount = clamp(progress);
    writeRevealMask(profile, field, amount, time, mask);
    const centerX = field.width / 2;
    const centerY = field.height / 2;
    const diagonal = Math.hypot(centerX, centerY);
    const zoom = 1 + (profile.zoom - 1) * (1 - amount);
    const dispersion = profile.dispersion;
    const shockwaveEnabled = ['halftone', 'denoise', 'cell-bloom'].includes(profile.reveal);
    const shockwaveAmount =
        shockwaveEnabled && amount > 0
            ? smoothstep(0, 0.08, amount) * (1 - smoothstep(0.55, 1, amount))
            : 0;
    const frontLineStrength = 0.22 * (1 - smoothstep(0.7, 0.88, amount));

    for (let index = 0; index < field.x.length; index++) {
        const offset = index * 4;
        const alpha = mask[offset + 3]! / 255;
        if (alpha <= 0) {
            output[offset] = 0;
            output[offset + 1] = 0;
            output[offset + 2] = 0;
            output[offset + 3] = 0;
            continue;
        }

        const x = field.x[index]!;
        const y = field.y[index]!;
        const deltaX = x - centerX;
        const deltaY = y - centerY;
        let sourceX = centerX + deltaX / zoom;
        let sourceY = centerY + deltaY / zoom;
        let moveX = 0;
        let moveY = 0;

        if (profile.reveal === 'fisheye') {
            const distance = Math.hypot(deltaX, deltaY);
            const front = Math.max(1, (1.3 * amount - 0.1) * diagonal);
            const ratio = clamp(distance / front);
            const lensFactor = 1 - 0.5 * (1 - amount) + 0.5 * (1 - amount) * ratio ** 2;
            const lensX = centerX + (sourceX - centerX) * lensFactor;
            const lensY = centerY + (sourceY - centerY) * lensFactor;
            moveX += lensX - sourceX;
            moveY += lensY - sourceY;
            const wave =
                Math.sin((distance - front) * 0.45) *
                Math.exp(-Math.abs(distance - front) / 24) *
                (1 - amount) *
                4;
            moveX += (deltaX / Math.max(1, distance)) * wave;
            moveY += (deltaY / Math.max(1, distance)) * wave;
        }

        const leftDistance = x;
        const rightDistance = field.width - x;
        const topDistance = y;
        const bottomDistance = field.height - y;
        const edgeDistance = Math.min(leftDistance, rightDistance, topDistance, bottomDistance);
        if (edgeDistance < 26) {
            const strength = profile.bend * 2 * (1 - amount) ** 0.7 * (1 - edgeDistance / 26) ** 2;
            if (edgeDistance === leftDistance) moveX += strength;
            else if (edgeDistance === rightDistance) moveX -= strength;
            else if (edgeDistance === topDistance) moveY += strength;
            else moveY -= strength;
        }

        const column = index % field.sampleWidth;
        const row = Math.floor(index / field.sampleWidth);
        const alphaLeft = mask[(row * field.sampleWidth + Math.max(0, column - 1)) * 4 + 3]! / 255;
        const alphaRight =
            mask[(row * field.sampleWidth + Math.min(field.sampleWidth - 1, column + 1)) * 4 + 3]! /
            255;
        const alphaAbove = mask[(Math.max(0, row - 1) * field.sampleWidth + column) * 4 + 3]! / 255;
        const alphaBelow =
            mask[
                (Math.min(field.sampleHeight - 1, row + 1) * field.sampleWidth + column) * 4 + 3
            ]! / 255;
        const gradientX = alphaRight - alphaLeft;
        const gradientY = alphaBelow - alphaAbove;
        const gradientLength = Math.hypot(gradientX, gradientY);
        const frontBand = Math.exp(-(((alpha - 0.5) * 4) ** 2));
        const frontBend =
            gradientLength > 0.04
                ? profile.bend * frontBand * (1 - smoothstep(0.7, 0.88, amount))
                : 0;
        if (frontBend) {
            moveX += (gradientX / gradientLength) * frontBend;
            moveY += (gradientY / gradientLength) * frontBend;
        }

        let wavePosition = 0;
        if (shockwaveAmount > 0) {
            const distance = Math.hypot(deltaX, deltaY);
            const ringRadius = amount * diagonal * 1.25;
            const ringWidth = diagonal * 0.12;
            wavePosition = (distance - ringRadius) / ringWidth;
            const waveOffset =
                profile.bend *
                1.6 *
                2.33 *
                0.75 *
                wavePosition *
                Math.exp(-((0.75 * wavePosition) ** 2)) *
                shockwaveAmount;
            moveX += (deltaX / Math.max(1, distance)) * waveOffset;
            moveY += (deltaY / Math.max(1, distance)) * waveOffset;
        }

        sourceX += moveX;
        sourceY += moveY;

        if (profile.reveal === 'stream') {
            const front = field.height * (1.22 * amount - 0.06);
            const bandHeight = field.height * 0.16;
            const distanceToFront = front - y;
            if (distanceToFront > 0 && distanceToFront < bandHeight) {
                const block = 2 + (1 - distanceToFront / bandHeight) * 14;
                sourceX = Math.floor(sourceX / block) * block + block / 2;
                sourceY = Math.floor(sourceY / block) * block + block / 2;
            }
        }

        const red = sampleColor(
            source,
            field,
            sourceX + moveX * dispersion,
            sourceY + moveY * dispersion,
            0
        );
        const green = sampleColor(source, field, sourceX, sourceY, 1);
        const blue = sampleColor(
            source,
            field,
            sourceX - moveX * dispersion,
            sourceY - moveY * dispersion,
            2
        );
        const sourceAlpha = sampleColor(source, field, sourceX, sourceY, 3) / 255;
        let outputRed = red;
        let outputGreen = green;
        let outputBlue = blue;

        const line = frontLineStrength * frontBand;
        outputRed = outputRed * (1 - line) + 255 * line;
        outputGreen = outputGreen * (1 - line) + 255 * line;
        outputBlue = outputBlue * (1 - line) + 255 * line;

        if (shockwaveAmount > 0) {
            const glow = shockwaveAmount * Math.exp(-0.5 * wavePosition ** 2) * 0.12;
            const colorPosition = clamp((wavePosition + 1) / 2) * (shockwaveStops.length - 1);
            const lowerStop = Math.floor(colorPosition);
            const upperStop = Math.min(shockwaveStops.length - 1, lowerStop + 1);
            const colorBlend = colorPosition - lowerStop;
            outputRed =
                outputRed * (1 - glow) +
                (shockwaveStops[lowerStop]![0]! * (1 - colorBlend) +
                    shockwaveStops[upperStop]![0]! * colorBlend) *
                    glow;
            outputGreen =
                outputGreen * (1 - glow) +
                (shockwaveStops[lowerStop]![1]! * (1 - colorBlend) +
                    shockwaveStops[upperStop]![1]! * colorBlend) *
                    glow;
            outputBlue =
                outputBlue * (1 - glow) +
                (shockwaveStops[lowerStop]![2]! * (1 - colorBlend) +
                    shockwaveStops[upperStop]![2]! * colorBlend) *
                    glow;
        }

        output[offset] = outputRed;
        output[offset + 1] = outputGreen;
        output[offset + 2] = outputBlue;
        output[offset + 3] = Math.round(alpha * sourceAlpha * 255);
    }
}

export function easeImageReveal(progress: number) {
    const x = clamp(progress);
    const x2 = x * x;
    const x3 = x2 * x;
    return 3 * x2 - 2 * x3;
}
