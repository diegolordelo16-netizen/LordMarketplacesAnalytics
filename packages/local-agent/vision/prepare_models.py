"""Build-time only: fetch pinned upstream PaddleOCR ONNX weights, verifying SHA256."""
import hashlib
import json
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parent
manifest = json.loads((ROOT / "models.json").read_text(encoding="utf-8"))
models = ROOT / "models"
models.mkdir(exist_ok=True)
for model in manifest["models"]:
    target = models / model["name"]
    if target.is_file() and hashlib.sha256(target.read_bytes()).hexdigest() == model["sha256"]:
        continue
    with urlopen(model["url"], timeout=90) as response:
        data = response.read(100 * 1024 * 1024 + 1)
    if len(data) > 100 * 1024 * 1024 or hashlib.sha256(data).hexdigest() != model["sha256"]:
        raise RuntimeError("Model integrity check failed: " + model["name"])
    temp = target.with_suffix(".tmp")
    temp.write_bytes(data)
    temp.replace(target)
    print("Verified", target.name)
