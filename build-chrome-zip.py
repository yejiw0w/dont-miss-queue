#!/usr/bin/env python3
"""Packs the extension into a ZIP for the Chrome Web Store.

Run it from anywhere:  python3 build-chrome-zip.py

The ZIP holds everything in extension/ with manifest.json at the top level,
which is what the store expects. One thing differs from the folder: the parts
of the manifest that are only there for Firefox ("browser_specific_settings",
and the "scripts" list under "background") are left out of the ZIP's manifest,
so Chrome has nothing to warn about. The files on disk are not changed. The
result goes in dist/, named after the version in the manifest.
"""
import json
import pathlib
import zipfile

HERE = pathlib.Path(__file__).resolve().parent
SOURCE = HERE / "extension"
FIREFOX_ONLY_KEYS = ["browser_specific_settings"]


def chrome_manifest():
    """The manifest as Chrome should get it: without the Firefox-only parts."""
    manifest = json.loads((SOURCE / "manifest.json").read_text())
    for key in FIREFOX_ONLY_KEYS:
        manifest.pop(key, None)
    # Chrome runs "service_worker"; "scripts" is how Firefox loads the same file.
    manifest.get("background", {}).pop("scripts", None)
    return manifest


def main():
    manifest = chrome_manifest()

    out = HERE / "dist" / f"dont-miss-queue-{manifest['version']}-chrome.zip"
    out.parent.mkdir(exist_ok=True)

    files = sorted(
        path for path in SOURCE.rglob("*")
        if path.is_file() and not path.name.startswith(".")
    )
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        for path in files:
            name = path.relative_to(SOURCE).as_posix()
            if name == "manifest.json":
                archive.writestr(name, json.dumps(manifest, indent=2) + "\n")
            else:
                archive.write(path, name)

    print(f"wrote {out} ({out.stat().st_size:,} bytes, {len(files)} files)")


if __name__ == "__main__":
    main()
