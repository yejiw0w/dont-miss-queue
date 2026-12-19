"""Makes the Chrome Web Store screenshot for Don't Miss Queue: 1280x800, PNG,
square corners, no alpha channel.

The popup and the match-room reminder in the picture are the extension's own
files: the popup is popup.html with its stylesheet, and the reminder is built
by reminder.js and styled by reminder.css. Only the frame around them (the
headline, and a plain stand-in for FACEIT's connect block) is drawn here.

Usage: python3 build_store_screenshot.py <extension folder> <output png> [skip]

Without "skip" it makes the main picture: the reminder and the popup. With it,
it makes the second picture: the reminder after Skip this match was pressed.
"""
import base64
import html
import json
import pathlib
import struct
import subprocess
import sys
import tempfile
import zlib

EXT = pathlib.Path(sys.argv[1])
OUT = pathlib.Path(sys.argv[2])
SKIPPED = len(sys.argv) > 3 and sys.argv[3] == "skip"  # the "Skip this match" picture
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
WIDTH, HEIGHT = 1280, 800


def data_uri(path, mime):
    return f"data:{mime};base64," + base64.b64encode(path.read_bytes()).decode()


manifest = json.loads((EXT / "manifest.json").read_text())
font_uri = data_uri(EXT / "fonts" / "Cooper-Medium.woff2", "font/woff2")
mono_uri = data_uri(EXT / "fonts" / "Courier-Prime-Sans.ttf", "font/ttf")
icon_uri = data_uri(EXT / "icons" / "icon-48.png", "image/png")  # edge to edge; the 128px one is padded


def popup_document():
    """popup.html as one self-contained document, showing the On state."""
    css = (EXT / "popup" / "popup.css").read_text()
    css = css.replace('url("../fonts/Cooper-Medium.woff2")', f'url("{font_uri}")')
    css = css.replace('url("../fonts/Courier-Prime-Sans.ttf")', f'url("{mono_uri}")')
    assert "../fonts/" not in css, "a font in popup.css isn't inlined"
    page = (EXT / "popup" / "popup.html").read_text()
    page = page.replace('<link rel="stylesheet" href="popup.css">', f"<style>{css}</style>")
    page = page.replace('<script src="../shared/settings.js"></script>', "")
    page = page.replace('<script src="popup.js"></script>', "")
    # popup.js would do these three things: show the choices, pick On, fill in the version.
    page = page.replace("<body>", '<body class="ready">')
    page = page.replace('id="auto-requeue-on"', 'id="auto-requeue-on" checked')
    page = page.replace('rel="noopener noreferrer"></a>', f'rel="noopener noreferrer">v{manifest["version"]}</a>')
    assert "<style>" in page and 'class="ready"' in page and "checked" in page and f'v{manifest["version"]}' in page
    return page


def us_flag():
    """The US flag as inline SVG: 13 stripes, and 50 stars as small dots."""
    w, h = 52.0, 32.0
    stripe = h / 13
    canton_w, canton_h = w * 0.4, stripe * 7
    stripes = "".join(
        f'<rect y="{i * stripe:.3f}" width="{w}" height="{stripe:.3f}" fill="#b22234"/>'
        for i in range(0, 13, 2)
    )
    stars = []
    for row in range(9):
        count, offset = (6, 1) if row % 2 == 0 else (5, 2)
        for col in range(count):
            x = canton_w * (offset + 2 * col) / 12
            y = canton_h * (row + 1) / 10
            stars.append(f'<circle cx="{x:.2f}" cy="{y:.2f}" r="0.6" fill="#fff"/>')
    return (
        f'<svg class="flag" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w:g} {h:g}" aria-hidden="true">'
        f'<rect width="{w:g}" height="{h:g}" fill="#fff"/>{stripes}'
        f'<rect width="{canton_w:.2f}" height="{canton_h:.3f}" fill="#3c3b6e"/>{"".join(stars)}</svg>'
    )


FLAG = us_flag()

reminder_css = (EXT / "content" / "reminder.css").read_text()
reminder_js = (EXT / "content" / "reminder.js").read_text()

BODY_MAIN = f"""<div class="pitch">
  <div class="brand"><img src="{icon_uri}" alt=""><span><span class="dont">Don’t</span> Miss Queue</span></div>
  <h1 class="headline">Back in queue<br>the moment a match<br>is dodged.</h1>
  <p class="sub">When a player doesn’t connect, it presses FACEIT’s requeue button for you.</p>
</div>

<div class="shots">
  <p class="caption">In the match room</p>
  <div class="frame room-frame">
    <div class="room">
      <h6>Time to connect</h6>
      <h5 id="timer">02:47</h5>
      <div class="row-title">Server</div>
      <div class="row">{FLAG}Chicago</div>
    </div>
  </div>

  <p class="caption">In your toolbar</p>
  <div class="frame popup-frame"><iframe title="popup" srcdoc="{html.escape(popup_document(), quote=True)}"></iframe></div>
</div>

<script>
{reminder_js}
function placeUnderCountdown(element) {{ document.getElementById('timer').after(element); }}
createReminder(() => {{}}).show({{ skipped: false, byParty: false, folded: false }});
</script>
"""

BODY_SKIP = f"""<div class="pitch">
  <div class="brand"><img src="{icon_uri}" alt=""><span><span class="dont">Don’t</span> Miss Queue</span></div>
  <h1 class="headline">Want the dodge? Skip that one match.</h1>
  <p class="sub">One press leaves this match alone, and Undo takes it back. Don’t Miss Queue stays on for your next match.</p>
  <p class="sub also">In a party? Pressing Skip does it for everyone else who has the extension too.</p>
</div>

<div class="shots solo">
  <p class="caption">After pressing Skip this match</p>
  <div class="frame room-frame">
    <div class="room">
      <h6>Time to connect</h6>
      <h5 id="timer">02:47</h5>
      <div class="row-title">Server</div>
      <div class="row">{FLAG}Chicago</div>
    </div>
  </div>
</div>

<script>
{reminder_js}
function placeUnderCountdown(element) {{ document.getElementById('timer').after(element); }}
createReminder(() => {{}}).show({{ skipped: true, byParty: false, folded: false }});
</script>
"""

BODY = BODY_SKIP if SKIPPED else BODY_MAIN

PAGE = f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<style>
@font-face {{ font-family: "Cooper"; src: url("{font_uri}") format("woff2"); font-weight: 500; font-display: block; }}
html, body {{ margin: 0; width: {WIDTH}px; height: {HEIGHT}px; overflow: hidden; }}
body {{ position: relative; background: #0b0b0b; color: #f1f1f1; font: 16px/1.5 system-ui, -apple-system, "Helvetica Neue", sans-serif; }}

.pitch {{ position: absolute; left: 84px; top: 204px; width: 500px; }}
.brand {{ display: flex; align-items: center; gap: 14px; margin-bottom: 44px; font: 500 26px/1 "Cooper", Georgia, serif; }}
.brand img {{ width: 44px; height: 44px; display: block; }}
.brand .dont {{ color: #ff4b00; }}  /* the name as the popup shows it while switched on */
.headline {{ margin: 0 0 26px; font: 500 58px/1.07 "Cooper", Georgia, serif; letter-spacing: -0.005em; }}
.sub {{ margin: 0; max-width: 450px; color: #a7a7a7; font-size: 20px; line-height: 1.5; }}
.sub.also {{ margin-top: 18px; }}

.shots {{ position: absolute; left: 668px; top: 40px; width: 540px; }}
.caption {{ margin: 0 0 12px; color: #6f6f6f; font-size: 12px; font-weight: 600; letter-spacing: 0.1em; text-transform: uppercase; }}
.frame {{ border-radius: 10px; background: #060606; box-shadow: 0 0 0 1px #ffffff24, 0 18px 50px #000; overflow: hidden; }}

/* A plain stand-in for the middle of FACEIT's match room, drawn 1.4 times its real size. */
.room-frame {{ width: 540px; height: 424px; margin-bottom: 28px; }}
.shots:not(.solo) .room {{ padding-top: 18px; }}
.room {{ width: 345px; padding: 22px 20px 0; transform: scale(1.4); transform-origin: top left; text-align: center; color: #cccccc; }}
.room h6 {{ margin: 0 0 8px; font: 600 16px/1.25 system-ui, sans-serif; color: #cccccc; }}
.room h5 {{ margin: 0 0 24px; font: 700 22px/1.25 system-ui, sans-serif; color: #ff4b00; }}
.room .row-title {{ margin: 0 0 8px; text-align: left; font: 600 14px/1.3 system-ui, sans-serif; color: #f1f1f1; }}
.room .row {{ height: 48px; margin: 0 0 12px; padding: 0 14px 0 7px; display: flex; align-items: center; gap: 9px; border-radius: 4px; background: #1d1d1d; font: 600 14px/1 system-ui, sans-serif; color: #cccccc; }}
.room .flag {{ display: block; width: 52px; height: 32px; border-radius: 2px; }}

/* The second picture has one larger panel, centred in the height. */
.shots.solo {{ left: 644px; top: 152px; width: 572px; }}
.shots.solo .room-frame {{ width: 572px; height: 462px; margin-bottom: 0; }}
.shots.solo .room {{ transform: scale(1.485); }}

/* The popup, drawn 1.8 times its real size. */
.popup-frame {{ width: 540px; height: 209px; }}
.popup-frame iframe {{ display: block; width: 300px; height: 116px; border: 0; transform: scale(1.8); transform-origin: top left; }}

/* The extension's own stylesheet for the reminder, unchanged. */
{reminder_css}

/* One thing is left out of the store pictures: the fold arrow in the note's
   corner. At this size it draws the eye away from the sentence. Without it the
   sentence has the whole width again. */
.dmq-reminder-fold {{ display: none; }}
.dmq-reminder-texts {{ padding-right: 0; }}
</style>
</head>
<body>
{BODY}
</body>
</html>
"""


def png_to_rgb(data):
    """Re-encodes a PNG without its alpha channel (the store wants 24-bit)."""
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    pos, chunks = 8, []
    while pos < len(data):
        length, kind = struct.unpack(">I4s", data[pos:pos + 8])
        chunks.append((kind, data[pos + 8:pos + 8 + length]))
        pos += 12 + length
    width, height, depth, colour, _, _, interlace = struct.unpack(">IIBBBBB", dict(chunks)[b"IHDR"])
    assert depth == 8 and interlace == 0 and colour in (2, 6), (depth, colour, interlace)
    bpp = 4 if colour == 6 else 3
    raw = zlib.decompress(b"".join(body for kind, body in chunks if kind == b"IDAT"))
    stride = width * bpp
    previous = bytearray(stride)
    rows = []
    for y in range(height):
        start = y * (stride + 1)
        kind, line = raw[start], bytearray(raw[start + 1:start + 1 + stride])
        for i in range(stride):
            left = line[i - bpp] if i >= bpp else 0
            up = previous[i]
            upper_left = previous[i - bpp] if i >= bpp else 0
            if kind == 1:
                line[i] = (line[i] + left) & 255
            elif kind == 2:
                line[i] = (line[i] + up) & 255
            elif kind == 3:
                line[i] = (line[i] + ((left + up) >> 1)) & 255
            elif kind == 4:
                p = left + up - upper_left
                pa, pb, pc = abs(p - left), abs(p - up), abs(p - upper_left)
                line[i] = (line[i] + (left if pa <= pb and pa <= pc else up if pb <= pc else upper_left)) & 255
        previous = line
        if bpp == 4:
            assert all(line[i] == 255 for i in range(3, stride, 4 * 97)), "picture is not fully opaque"
            rows.append(b"\x00" + bytes(b for i in range(0, stride, 4) for b in line[i:i + 3]))
        else:
            rows.append(b"\x00" + bytes(line))

    def chunk(kind, body):
        return struct.pack(">I", len(body)) + kind + body + struct.pack(">I", zlib.crc32(kind + body))

    header = struct.pack(">IIBBBBB", width, height, 8, 2, 0, 0, 0)
    return width, height, (
        b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header)
        + chunk(b"IDAT", zlib.compress(b"".join(rows), 9)) + chunk(b"IEND", b"")
    )


with tempfile.TemporaryDirectory() as tmp:
    tmp = pathlib.Path(tmp)
    page = tmp / "shot.html"
    shot = tmp / "shot.png"
    page.write_text(PAGE)
    subprocess.run(
        [CHROME, "--headless=new", "--disable-gpu", "--hide-scrollbars", "--no-first-run",
         "--force-device-scale-factor=1", f"--window-size={WIDTH},{HEIGHT}",
         f"--user-data-dir={tmp / 'profile'}", "--virtual-time-budget=3000",
         f"--screenshot={shot}", page.as_uri()],
        check=True, capture_output=True, timeout=120,
    )
    width, height, rgb = png_to_rgb(shot.read_bytes())

assert (width, height) == (WIDTH, HEIGHT), f"got {width}x{height}"
OUT.parent.mkdir(parents=True, exist_ok=True)
OUT.write_bytes(rgb)
print(f"wrote {OUT} ({width}x{height}, {len(rgb):,} bytes, 24-bit)")
