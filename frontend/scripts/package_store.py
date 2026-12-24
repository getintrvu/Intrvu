"""Packages dist/ into a zip for the Chrome Web Store.

    npm run build
    python scripts/package_store.py

Writes release/intrvufit-<version>.zip with the manifest at the zip root, forward-slash paths, no
"key" field (the store owns the extension's identity), and no source maps. Prints a summary so you
can check what you are about to upload.
"""
import json
import os
import sys
import zipfile

SRC = "dist"


def main() -> int:
    manifest_path = os.path.join(SRC, "manifest.json")
    if not os.path.exists(manifest_path):
        print("dist/manifest.json not found. Run `npm run build` first.")
        return 1
    version = json.load(open(manifest_path, encoding="utf-8"))["version"]

    os.makedirs("release", exist_ok=True)
    out = os.path.join("release", f"intrvufit-{version}.zip")
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as archive:
        for root, _dirs, files in os.walk(SRC):
            for name in sorted(files):
                path = os.path.join(root, name)
                arcname = os.path.relpath(path, SRC).replace(os.sep, "/")
                if arcname == "manifest.json":
                    manifest = json.load(open(path, encoding="utf-8"))
                    manifest.pop("key", None)
                    archive.writestr(arcname, json.dumps(manifest, indent=2))
                elif not arcname.endswith(".map"):
                    archive.write(path, arcname)

    check = zipfile.ZipFile(out)
    names = check.namelist()
    manifest = json.loads(check.read("manifest.json"))
    backslash = "\\"
    problems = [n for n in names if n.startswith("./") or backslash in n]
    print(f"wrote {out}  ({os.path.getsize(out) // 1024} KB, {len(names)} files)")
    print(f"name: {manifest['name']} | version: {manifest['version']} | min Chrome: {manifest.get('minimum_chrome_version')}")
    print(f"manifest at zip root: {'manifest.json' in names} | bad paths: {problems or 'none'} | has key field: {'key' in manifest}")
    print(f"permissions: {manifest['permissions']}")
    print(f"host permissions: {manifest['host_permissions']}")
    print(f"files: {names}")
    leftovers = [n for n in names if n.endswith((".map", ".ts", ".tsx")) or ".env" in n or "node_modules" in n]
    print(f"source / env / map files inside: {leftovers or 'none'}")
    return 1 if problems or leftovers or "key" in manifest or "manifest.json" not in names else 0


if __name__ == "__main__":
    sys.exit(main())
