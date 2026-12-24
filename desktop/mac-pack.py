"""Pack Engine Studio.app as tar.gz from Electron's macOS zip on any system.

Used by mac-cross.cjs. The archive keeps the framework's links and file modes,
which Windows itself cannot store on disk. Usage:
  python -I mac-pack.py <plan.json>
"""
import io, json, plistlib, stat, struct, sys, tarfile, zipfile
from pathlib import Path

plan = json.loads(Path(sys.argv[1]).read_text("utf8"))
SOURCE = "Electron.app/"
APP = plan["bundle"] + "/"
MAIN = "Contents/MacOS/Electron"
FRAMEWORK = "Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework"


def icns(png):
    width = struct.unpack(">I", png[16:20])[0]
    kinds = {256: b"ic08", 512: b"ic09", 1024: b"ic10"}
    if width not in kinds:
        raise SystemExit("icon.png must be 256, 512 or 1024 pixels wide, not %d" % width)
    body = kinds[width] + struct.pack(">I", len(png) + 8) + png
    return b"icns" + struct.pack(">I", len(body) + 8) + body


def info(raw, name):
    p = plistlib.loads(raw)
    if name == "Contents/Info.plist":
        p.update(CFBundleName=plan["name"], CFBundleDisplayName=plan["title"], CFBundleExecutable=plan["name"],
                 CFBundleIdentifier=plan["id"], CFBundleShortVersionString=plan["version"], CFBundleVersion=plan["version"],
                 CFBundleIconFile="icon.icns", LSApplicationCategoryType="public.app-category.music",
                 ElectronAsarIntegrity={"Resources/app.asar": {"algorithm": "SHA256", "hash": plan["asarHash"]}})
        p.pop("CFBundleIconName", None)
    else:
        p["CFBundleIdentifier"] = p["CFBundleIdentifier"].replace("com.github.Electron", plan["id"])
    return plistlib.dumps(p)


zf = zipfile.ZipFile(plan["electron"])
with tarfile.open(plan["output"], "w:gz", compresslevel=6) as tar:
    def put(name, data, mode=0o644):
        entry = tarfile.TarInfo(APP + name)
        entry.size, entry.mode, entry.mtime = len(data), mode, plan["time"]
        tar.addfile(entry, io.BytesIO(data))

    seen = set()
    for item in zf.infolist():
        if not item.filename.startswith(SOURCE) or item.filename.endswith("/"):
            continue
        name = item.filename[len(SOURCE):]
        if name in ("Contents/Resources/default_app.asar", "Contents/Resources/electron.icns") or "_CodeSignature/" in name:
            continue
        mode, data = item.external_attr >> 16, zf.read(item)
        if stat.S_ISLNK(mode):
            entry = tarfile.TarInfo(APP + name)
            entry.type, entry.linkname, entry.mtime = tarfile.SYMTYPE, data.decode(), plan["time"]
            tar.addfile(entry)
            continue
        seen.add(name)
        if name == MAIN:
            name = "Contents/MacOS/" + plan["name"]
        elif name == FRAMEWORK:
            data = Path(plan["framework"]).read_bytes()
        elif name == "Contents/Info.plist" or name.endswith(".app/Contents/Info.plist"):
            data = info(data, name)
        put(name, data, stat.S_IMODE(mode) or 0o644)
    for need in (MAIN, FRAMEWORK, "Contents/Info.plist"):
        if need not in seen:
            raise SystemExit("Electron archive has no " + need)
    put("Contents/Resources/icon.icns", icns(Path(plan["icon"]).read_bytes()))
    for file in plan["files"]:
        put("Contents/Resources/" + file["to"], Path(file["from"]).read_bytes(), 0o755 if file.get("run") else 0o644)
