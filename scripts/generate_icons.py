"""Generate anti-aliased PNG icons (16, 32, 48, 128) for MediaCatcher using stdlib only."""
import math
import os
import struct
import zlib


def write_png(path, width, height, rgba_rows):
    def chunk(tag, data):
        return (
            struct.pack("!I", len(data))
            + tag
            + data
            + struct.pack("!I", zlib.crc32(tag + data) & 0xFFFFFFFF)
        )

    raw = bytearray()
    for row in rgba_rows:
        raw.append(0)
        raw.extend(row)

    ihdr = struct.pack("!IIBBBBB", width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw), 9)
    png = b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", idat) + chunk(b"IEND", b"")
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "wb") as f:
        f.write(png)


def sd_rounded_box(px, py, bx, by, r):
    qx = abs(px) - bx + r
    qy = abs(py) - by + r
    return math.hypot(max(qx, 0.0), max(qy, 0.0)) + min(max(qx, qy), 0.0) - r


def sd_segment(px, py, ax, ay, bx, by):
    pax, pay = px - ax, py - ay
    bax, bay = bx - ax, by - ay
    h = max(0.0, min(1.0, (pax * bax + pay * bay) / (bax * bax + bay * bay)))
    return math.hypot(pax - bax * h, pay - bay * h)


def render_icon(size):
    rows = []
    # Supersample 2x2 for smooth edges
    samples = [(-0.25, -0.25), (0.25, -0.25), (-0.25, 0.25), (0.25, 0.25)]
    for y in range(size):
        row = bytearray()
        for x in range(size):
            r_acc = g_acc = b_acc = a_acc = 0.0
            for sx, sy in samples:
                nx = ((x + 0.5 + sx) / size) * 2.0 - 1.0
                ny = ((y + 0.5 + sy) / size) * 2.0 - 1.0

                bg_dist = sd_rounded_box(nx, ny, 0.88, 0.88, 0.36)
                if bg_dist > 0.03:
                    continue

                bg_alpha = max(0.0, min(1.0, 0.5 - bg_dist * size * 0.5))

                # Indigo -> Pink gradient
                t = max(0.0, min(1.0, (nx + ny + 1.6) / 3.2))
                br = 79 + t * (236 - 79)
                bg = 70 + t * (72 - 70)
                bb = 229 + t * (153 - 229)

                # White downward download arrow + tray
                d_shaft = sd_segment(nx, ny, 0.0, -0.42, 0.0, 0.20)
                d_left = sd_segment(nx, ny, -0.28, -0.04, 0.0, 0.24)
                d_right = sd_segment(nx, ny, 0.28, -0.04, 0.0, 0.24)
                d_tray_b = sd_segment(nx, ny, -0.44, 0.44, 0.44, 0.44)
                d_tray_l = sd_segment(nx, ny, -0.44, 0.26, -0.44, 0.44)
                d_tray_r = sd_segment(nx, ny, 0.44, 0.26, 0.44, 0.44)

                fg_dist = min(d_shaft, d_left, d_right, d_tray_b, d_tray_l, d_tray_r) - 0.075
                fg_alpha = max(0.0, min(1.0, 0.5 - fg_dist * size * 0.5))

                cr = br * (1.0 - fg_alpha) + 255.0 * fg_alpha
                cg = bg * (1.0 - fg_alpha) + 255.0 * fg_alpha
                cb = bb * (1.0 - fg_alpha) + 255.0 * fg_alpha

                r_acc += cr * bg_alpha
                g_acc += cg * bg_alpha
                b_acc += cb * bg_alpha
                a_acc += bg_alpha

            inv = 1.0 / len(samples)
            a = int(round(a_acc * inv * 255.0))
            if a > 0:
                r = int(round(min(255.0, (r_acc / a_acc))))
                g = int(round(min(255.0, (g_acc / a_acc))))
                b = int(round(min(255.0, (b_acc / a_acc))))
            else:
                r = g = b = 0
            row.extend((r, g, b, a))
        rows.append(row)
    return rows


def main():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    for size in (16, 32, 48, 128):
        out = os.path.join(root, "icons", f"icon{size}.png")
        write_png(out, size, size, render_icon(size))
        print(f"Generated {out}")


if __name__ == "__main__":
    main()
