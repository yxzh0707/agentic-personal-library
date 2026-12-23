"""Explicit, verified download for offline retrieval. Never invoked by library."""
import hashlib
import json
import os
import tempfile
from pathlib import Path
from urllib.request import urlopen

manifest = json.loads(Path(__file__).with_name("model.json").read_text())
REVISION = manifest["revision"]
FILES = manifest["files"]
LOCAL = Path(__file__).resolve().parents[1] / ".local"
TARGET = LOCAL / "bge-m3"


def verify(path, size, digest):
    if path.is_symlink() or not path.is_file() or path.stat().st_size != size:
        return False
    with path.open("rb") as handle:
        sha = hashlib.sha256()
        for block in iter(lambda: handle.read(1024 * 1024), b""):
            sha.update(block)
    return sha.hexdigest() == digest


def install():
    os.umask(0o077)
    if LOCAL.is_symlink() or TARGET.is_symlink():
        raise SystemExit("请使用项目内的独立目录。")
    LOCAL.mkdir(mode=0o700, exist_ok=True)
    if TARGET.exists():
        if not all(verify(TARGET / Path(name).name, n, h) for name, n, h in FILES):
            raise SystemExit("检测到不匹配的文件，现有目录未被覆盖。请检查 .local/bge-m3")
        print("BGE-M3 INT8 已安装，文件校验通过。")
        return
    with tempfile.TemporaryDirectory(dir=LOCAL, prefix="model-download-") as directory:
        for name, size, sha in FILES:
            path = Path(directory) / Path(name).name
            url = "https://huggingface.co/Xenova/bge-m3/resolve/" + REVISION + "/" + name
            with urlopen(url, timeout=90) as source, path.open("xb") as out:
                if not source.geturl().startswith("https://"):
                    raise SystemExit("模型下载要求 HTTPS。")
                for block in iter(lambda: source.read(1024 * 1024), b""):
                    if out.tell() + len(block) > size:
                        raise SystemExit("下载的文件超出预期长度。")
                    out.write(block)
            if not verify(path, size, sha):
                raise SystemExit("模型文件校验失败。")
            print(path.name, size, "SHA-256 OK", flush=True)
        Path(directory).rename(TARGET)
    print("BGE-M3 INT8 已安装到项目独立目录。")


if __name__ == "__main__":
    install()
