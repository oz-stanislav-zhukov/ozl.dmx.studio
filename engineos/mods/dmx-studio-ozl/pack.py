#!/usr/bin/env python3
"""Build a deterministic NH10 Mod Hub archive on the host, not on Engine OS."""
import argparse
import gzip
import hashlib
import io
import json
from pathlib import Path
import struct
import tarfile

VERSION = "1.2.1"
UPSTREAM_COMMIT = "2f03c2974b0699e322ea457641e90caef504916a"
UPSTREAM_HASH = "8bad76bb648e4f80916197c3180a642dace06bddab127e0770bddc62a5b5a350"
HELPER_HASH = "abd4a1828666ae6122412fd2a71917301f41ae00a2ef7efb372120bc8f6be183"
HELPER_BYTES = 3_276_962
HELPER_MEMBER = "bin/enginex-mod-helper-armv7"
MAX_BYTES = 16 << 20


def sha(data):
    return hashlib.sha256(data).hexdigest()


def input_bytes(path, digest):
    data = path.read_bytes()
    if sha(data) != digest:
        raise ValueError(f"unexpected SHA256 for {path}")
    return data


def check_elf(data):
    if len(data) != HELPER_BYTES or data[:6] != b"\x7fELF\x01\x01":
        raise ValueError("expected the vetted 32-bit little-endian candidate")
    machine, = struct.unpack_from("<H", data, 18)
    phoff, = struct.unpack_from("<I", data, 28)
    phsize, phnum = struct.unpack_from("<HH", data, 42)
    if machine != 40 or phoff + phnum * phsize > len(data) or phnum < 1 or phsize < 32:
        raise ValueError("invalid ARM executable")
    if any(struct.unpack_from("<I", data, phoff + i * phsize)[0] == 3 for i in range(phnum)):
        raise ValueError("ARM payload depends on a dynamic loader")


def assemble(args):
    stock = input_bytes(args.upstream, UPSTREAM_HASH)
    helper = input_bytes(args.helper, HELPER_HASH)
    if input_bytes(args.source_rebuild, HELPER_HASH) != helper:
        raise ValueError("vetted helper does not match the source rebuild")
    check_elf(helper)
    root = args.repo.resolve()
    source = root / "controller-helper"
    files = {}
    with tarfile.open(fileobj=io.BytesIO(stock), mode="r:gz") as original:
        manifest = json.load(original.extractfile("mod.json"))
        if (manifest.get("id"), manifest.get("version"), manifest.get("script")) != ("dmx-studio", "1.2.0", "start.sh"):
            raise ValueError("not the pinned official DMX Studio mod")
        for name in ("Panel.qml", "start.sh", "LICENSE"):
            entry = original.getmember(name)
            if not entry.isfile():
                raise ValueError(f"not a regular official file: {name}")
            files[name] = original.extractfile(entry).read()
        files["README.upstream.md"] = original.extractfile("README.md").read()
    manifest.update(
        version=VERSION, name="DMX Studio (ozL, NH10)", official=False,
        author=manifest["author"] + " & ozL",
        homepage="https://github.com/Cd1s/EngineX-OS/tree/v5.4.0.3-r4/docs/mods/src/dmx-studio",
        description="Unofficial NH10 derivative for EngineX r4: signal-driven colour and movement, scoped fixture manual leases, and battery telemetry. Offline-tested only.",
        supportedBoards=["nh10"], minEngineVersion="5.4.0", maxEngineVersion="5.4.0",
    )
    files["mod.json"] = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode()
    files["README.md"] = (Path(__file__).parent / "README.md").read_bytes()
    files["LICENSE.x-sys"] = args.xsys_license.read_bytes()
    for filename in ("go.mod", "go.sum"):
        files[f"src/{filename}"] = (source / filename).read_bytes()
    for name in ("audiotap", "dmx-studio", "helper", "modkit"):
        for file in sorted((source / name).glob("*.go")):
            files[f"src/{name}/{file.name}"] = file.read_bytes()
    for file in sorted((root / "profiles").glob("*.json")):
        files[f"profiles/{file.name}"] = file.read_bytes()
    files[HELPER_MEMBER] = helper
    provenance = {
        "modId": "dmx-studio", "modVersion": VERSION,
        "board": "nh10", "baseEngineVersion": "5.4.0",
        "upstreamModVersion": "1.2.0", "upstreamCommit": UPSTREAM_COMMIT,
        "upstreamArchiveSha256": UPSTREAM_HASH,
        "build": {"go": "go1.26.12", "GOOS": "linux", "GOARCH": "arm", "GOARM": "7", "CGO_ENABLED": "0"},
        "sha256": {n: sha(data) for n, data in sorted(files.items())},
        "testedHelperMatchesSourceRebuild": True,
    }
    files["BUILD-INFO.json"] = (json.dumps(provenance, indent=2) + "\n").encode()
    if sum(map(len, files.values())) > MAX_BYTES:
        raise ValueError("archive payload exceeds Mod Hub's 16 MiB cap")
    args.output.parent.mkdir(parents=True, exist_ok=True)
    with args.output.open("xb") as output:
        with gzip.GzipFile(filename="", fileobj=output, mode="wb", mtime=0) as gz:
            with tarfile.open(fileobj=gz, mode="w", format=tarfile.USTAR_FORMAT) as tar:
                for path, data in sorted(files.items()):
                    entry = tarfile.TarInfo(path)
                    entry.mode = 0o755 if path in ("start.sh", HELPER_MEMBER) else 0o644
                    entry.size = len(data)
                    entry.mtime = 0
                    tar.addfile(entry, io.BytesIO(data))
    final = args.output.read_bytes()
    if len(final) > MAX_BYTES:
        raise ValueError("compressed archive exceeds Mod Hub's 16 MiB cap")
    print(f"{sha(final)}  {args.output.name} ({len(final)} bytes)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    for flag in ("repo", "helper", "source-rebuild", "upstream", "xsys-license", "output"):
        parser.add_argument("--" + flag, required=True, type=Path)
    assemble(parser.parse_args())
