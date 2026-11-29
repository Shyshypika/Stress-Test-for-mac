import math
import struct
import sys
import zlib

SIZE = 1024
CENTER = SIZE / 2
MARGIN = 64
CORNER_RADIUS = 218
PIXELS = bytearray(SIZE * SIZE * 4)


def blend(index, color, alpha=1.0):
    for channel in range(3):
        PIXELS[index + channel] = round(
            PIXELS[index + channel] * (1.0 - alpha) + color[channel] * alpha
        )
    PIXELS[index + 3] = 255


def line_distance(x, y, start, end):
    x1, y1 = start
    x2, y2 = end
    dx = x2 - x1
    dy = y2 - y1
    length_squared = dx * dx + dy * dy
    position = 0 if length_squared == 0 else max(
        0, min(1, ((x - x1) * dx + (y - y1) * dy) / length_squared)
    )
    return math.hypot(x - (x1 + position * dx), y - (y1 + position * dy))


def draw_line(start, end, color, width):
    x1, y1 = start
    x2, y2 = end
    left = max(0, math.floor(min(x1, x2) - width - 1))
    right = min(SIZE - 1, math.ceil(max(x1, x2) + width + 1))
    top = max(0, math.floor(min(y1, y2) - width - 1))
    bottom = min(SIZE - 1, math.ceil(max(y1, y2) + width + 1))
    for y in range(top, bottom + 1):
        for x in range(left, right + 1):
            distance = line_distance(x, y, start, end)
            alpha = max(0.0, min(1.0, width + 0.75 - distance))
            if alpha:
                blend((y * SIZE + x) * 4, color, alpha)


def png_chunk(kind, data):
    payload = kind + data
    return struct.pack(">I", len(data)) + payload + struct.pack(">I", zlib.crc32(payload) & 0xFFFFFFFF)


for y in range(SIZE):
    vertical = y / (SIZE - 1)
    for x in range(SIZE):
        offset_x = abs(x - CENTER) - (CENTER - MARGIN - CORNER_RADIUS)
        offset_y = abs(y - CENTER) - (CENTER - MARGIN - CORNER_RADIUS)
        outside = math.hypot(max(offset_x, 0), max(offset_y, 0)) > CORNER_RADIUS
        index = (y * SIZE + x) * 4
        if outside:
            continue
        glow = max(0.0, 1.0 - math.hypot(x - 330, y - 250) / 800) * 0.14
        PIXELS[index] = round(15 + vertical * 10 + glow * 70)
        PIXELS[index + 1] = round(25 + vertical * 28 + glow * 100)
        PIXELS[index + 2] = round(49 + vertical * 48 + glow * 155)
        PIXELS[index + 3] = 255

for y in range(SIZE):
    for x in range(SIZE):
        dx = x - CENTER
        dy = y - CENTER
        radius = math.hypot(dx, dy)
        angle = math.degrees(math.atan2(dy, dx)) % 360
        in_arc = angle >= 135 or angle <= 45
        if in_arc and abs(radius - 330) < 11:
            alpha = max(0.0, min(1.0, 11.75 - abs(radius - 330)))
            blend((y * SIZE + x) * 4, (76, 202, 220), alpha)

for tick in range(11):
    angle = math.radians(135 + tick * 27)
    start = (CENTER + math.cos(angle) * 295, CENTER + math.sin(angle) * 295)
    end = (CENTER + math.cos(angle) * 319, CENTER + math.sin(angle) * 319)
    draw_line(start, end, (196, 241, 252), 4 if tick % 2 == 0 else 2)

wave = [
    (270, 560),
    (365, 560),
    (425, 450),
    (490, 625),
    (565, 390),
    (635, 520),
    (755, 520),
]
for start, end in zip(wave, wave[1:]):
    draw_line(start, end, (106, 242, 189), 13)

for y in range(500, 541):
    for x in range(735, 776):
        if math.hypot(x - 755, y - 520) <= 16:
            blend((y * SIZE + x) * 4, (220, 255, 242))

scanlines = bytearray()
stride = SIZE * 4
for y in range(SIZE):
    scanlines.append(0)
    scanlines.extend(PIXELS[y * stride:(y + 1) * stride])

image = (
    b"\x89PNG\r\n\x1a\n"
    + png_chunk(b"IHDR", struct.pack(">IIBBBBB", SIZE, SIZE, 8, 6, 0, 0, 0))
    + png_chunk(b"IDAT", zlib.compress(scanlines, 9))
    + png_chunk(b"IEND", b"")
)

with open(sys.argv[1], "wb") as icon:
    icon.write(image)
