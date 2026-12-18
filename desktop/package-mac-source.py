"""Make a private, minimal Mac build kit; never collect the whole checkout."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import json

root = Path(__file__).resolve().parents[1]
desktop = root / "desktop"
version = json.loads((desktop / "package.json").read_text(encoding="utf-8"))["version"]
output = desktop / "release" / "macos-source"
output.mkdir(parents=True, exist_ok=True)
dest = output / ("ozl.dmx.studio-" + version + "-macOS-source.zip")

# Explicit source types and directories. No show exports, runtime config, SSH,
# history, notes, installed dependencies, generated binaries or agent files.
files = {root / "go.mod", root / "BUILD-MacOS.command", root / "BUILD-MacOS.sh"}
if (root / "go.sum").is_file():
    files.add(root / "go.sum")
files.update((root / "cmd" / "ozl-dmx-studio").glob("*.go"))
files.update((root / "internal").rglob("*.go"))
files.update((root / "internal" / "profiles" / "builtin").glob("*.json"))
files.update((root / "profiles").glob("*.json"))
web = root / "web"
files.update(web / f for f in (
    "index.html", "package.json", "package-lock.json", "vite.config.ts",
    "tsconfig.json", "tsconfig.app.json", "tsconfig.node.json"))
sources = {".vue", ".ts", ".tsx", ".scss", ".css", ".svg", ".json", ".png"}
files.update(p for p in (web / "src").rglob("*") if p.is_file() and p.suffix in sources)
for f in ("main.cjs", "bridge.cjs", "policy.cjs", "preload.cjs", "caption.css", "build.cjs", "ny27.cjs", "ny27-now-playing.cjs",
          "ny27-admin-vault.cjs", "ny27-admin-access.cjs", "ny27-orders.cjs", "ny27-publisher-key.cjs", "NY27-ADMIN-KEY.md", "NY27-ORDERS.md", "package.json", "package-lock.json", "README.md", "assets/icon.png", "assets/icon.ico", "assets/icon.svg"):
    files.add(desktop / f)
files.update((desktop / "test").glob("*.cjs"))
files.update((desktop / "test").glob("*.ps1"))

def add(z, name, data, executable=False):
    item = ZipInfo("ozl.dmx.studio/" + name)
    item.create_system = 3
    item.external_attr = (0o100755 if executable else 0o100644) << 16
    item.compress_type = ZIP_DEFLATED
    z.writestr(item, data)

with ZipFile(dest, "w", compression=ZIP_DEFLATED, compresslevel=9) as z:
    for file in sorted(files):
        if file.is_symlink() or not file.resolve().is_relative_to(root):
            raise ValueError("Unexpected source path: " + str(file))
        rel = file.relative_to(root).as_posix()
        add(z, rel, file.read_bytes(), rel in ("BUILD-MacOS.command", "BUILD-MacOS.sh"))
    add(z, "MAC-START.txt", (
        "ozl.dmx.studio " + version + " — исходники для Mac, не готовое приложение.\n\n"
        "Нужны Go 1.26+, Node.js 24.19+, npm и Xcode Command Line Tools.\n"
        "Распакуйте архив. Дважды нажмите BUILD-MacOS.command или в Terminal: bash ./BUILD-MacOS.command\n"
        "По умолчанию собираются два DMG: в desktop/release/macos-arm64/ (Apple Silicon)\n"
        "и desktop/release/macos-x64/ (Intel). Публичная подпись и нотарификация не включены.\n"
        "В ZIP нет персонального connection.json или ключей SSH; параметры по умолчанию — из исходников проекта.\n"
        "Окно, подключение и порты описаны в desktop/README.md.\n"
    ).encode("utf-8"))
with ZipFile(dest) as z:
    assert z.testzip() is None
    assert z.getinfo("ozl.dmx.studio/BUILD-MacOS.command").external_attr >> 16 == 0o100755
    assert not any(i.filename.endswith("/connection.json") or "/node_modules/" in i.filename for i in z.infolist())
    print(dest, str(len(z.infolist())) + " files,", str(dest.stat().st_size) + " bytes")
