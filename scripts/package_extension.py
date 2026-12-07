"""Package MediaCatcher extension into a clean Chrome Web Store .zip archive."""
import json
import os
import zipfile


INCLUDE_FILES = [
    "manifest.json",
]

INCLUDE_DIRS = [
    "icons",
    "src",
]


def main():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    with open(os.path.join(root, "manifest.json"), "r", encoding="utf-8") as f:
        version = json.load(f).get("version", "1.0.0")

    dist_dir = os.path.join(root, "dist")
    os.makedirs(dist_dir, exist_ok=True)
    zip_path = os.path.join(dist_dir, f"mediacatcher-v{version}.zip")

    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        for rel in INCLUDE_FILES:
            full = os.path.join(root, rel)
            zf.write(full, rel)

        for folder in INCLUDE_DIRS:
            base = os.path.join(root, folder)
            for dirpath, _, filenames in os.walk(base):
                for name in sorted(filenames):
                    full = os.path.join(dirpath, name)
                    rel = os.path.relpath(full, root).replace("\\", "/")
                    zf.write(full, rel)

    print(f"Created package: {zip_path}")


if __name__ == "__main__":
    main()
