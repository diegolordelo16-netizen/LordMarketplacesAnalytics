"""Fetch only the pinned, MIT-licensed detector, never the legacy AGPL model."""
import hashlib
import json
from pathlib import Path
from urllib.request import urlopen
ROOT=Path(__file__).resolve().parent
spec=json.loads((ROOT/"omni-model.json").read_text(encoding="utf-8"))
target=ROOT/"models"/spec["name"]
target.parent.mkdir(exist_ok=True)
def digest(path):
    with path.open("rb") as stream:
        return hashlib.file_digest(stream,"sha256").hexdigest()
if not target.is_file() or target.stat().st_size!=spec["size"] or digest(target)!=spec["sha256"]:
    temp=target.with_suffix(".partial")
    try:
        with urlopen(spec["url"],timeout=120) as response,temp.open("wb") as output:
            size=0
            while chunk:=response.read(1024*1024):
                size+=len(chunk)
                if size>spec["size"]:
                    raise ValueError("Detector exceeds pinned size")
                output.write(chunk)
        if size!=spec["size"] or digest(temp)!=spec["sha256"]:
            raise ValueError("Detector integrity check failed")
        temp.replace(target)
    finally:
        temp.unlink(missing_ok=True)
print("Verified",target.name)
