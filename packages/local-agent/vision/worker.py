"""Lord Vision Engine: local PaddleOCR ONNX inference using RapidOCR.
Apache-2.0 upstream models and engine. Never accepts file paths or URLs from IPC.
"""
import contextlib
import hashlib
import json
import math
import sys
import time
from pathlib import Path

ROOT = Path(sys.executable).resolve().parent if getattr(sys, "frozen", False) else Path(__file__).resolve().parent

def recognize(data):
    import cv2
    import numpy as np
    from rapidocr import EngineType, LangRec, ModelType, OCRVersion, RapidOCR
    from rapidocr.utils.download_file import DownloadFile
    def offline_only(*args, **kwargs):
        raise RuntimeError("Runtime model download prohibited")
    DownloadFile.run = staticmethod(offline_only)
    manifest = json.loads((ROOT / "models.json").read_text(encoding="utf-8"))
    paths = {}
    for item in manifest["models"]:
        path = ROOT / "models" / item["name"]
        if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != item["sha256"]:
            raise RuntimeError("OCR model missing or invalid")
        paths[item["name"]] = str(path)
    if len(data) < 33 or data[:8] != b"\x89PNG\r\n\x1a\n" or data[12:16] != b"IHDR":
        raise ValueError("PNG required")
    width, height = int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")
    if not 0 < width <= 1280 or not 0 < height <= 1280 or width * height > 921600:
        raise ValueError("Invalid image dimensions")
    image = cv2.imdecode(np.frombuffer(data, dtype=np.uint8), cv2.IMREAD_COLOR)
    if image is None or image.shape[:2] != (height, width):
        raise ValueError("Invalid image")
    engine = RapidOCR(params={
        "Global.use_cls": False, "Global.log_level": "error",
        "Det.engine_type": EngineType.ONNXRUNTIME, "Rec.engine_type": EngineType.ONNXRUNTIME,
        "Det.ocr_version": OCRVersion.PPOCRV5, "Rec.ocr_version": OCRVersion.PPOCRV5,
        "Det.model_type": ModelType.MOBILE, "Rec.model_type": ModelType.MOBILE,
        "Rec.lang_type": LangRec.LATIN,
        "Det.model_path": paths["ch_PP-OCRv5_det_mobile.onnx"],
        "Rec.model_path": paths["latin_PP-OCRv5_rec_mobile.onnx"],
        "EngineConfig.onnxruntime.intra_op_num_threads": 2,
        "EngineConfig.onnxruntime.inter_op_num_threads": 1,
    })
    started = time.monotonic()
    output = engine(image, use_cls=False)
    boxes, texts, scores = getattr(output,"boxes",None), getattr(output,"txts",None), getattr(output,"scores",None)
    lines = []
    if boxes is not None and texts is not None and scores is not None:
        for box, text, score in zip(boxes, texts, scores):
            score = float(score)
            if not math.isfinite(score) or not 0 <= score <= 1 or not isinstance(text,str) or not text.strip():
                continue
            points = [[max(0,min(1,float(x)/width)),max(0,min(1,float(y)/height))] for x,y in box]
            if len(points) != 4 or not all(math.isfinite(v) for p in points for v in p):
                continue
            lines.append({"text":text[:500],"confidence":score,"box":points})
            if len(lines) >= 300:
                break
    result={"engine":"rapidocr-paddle-v5-latin","width":width,"height":height,"elapsedMs":round((time.monotonic()-started)*1000),"lines":lines}
    if "--omni" in sys.argv:
        try:
            from PIL import Image
            from omni_runtime import detect_onnx,fuse
            result["regions"]=fuse(detect_onnx(Image.fromarray(cv2.cvtColor(image,cv2.COLOR_BGR2RGB)),ROOT),lines)
            result["detectorStatus"]="OK"
        except Exception:
            result["regions"]=[]
            result["detectorStatus"]="UNAVAILABLE"
    return result

if __name__ == "__main__":
    try:
        data = sys.stdin.buffer.read(1050001)
        if len(data) > 1050000:
            raise ValueError("Image too large")
        with contextlib.redirect_stdout(sys.stderr):
            result = recognize(data)
        print(json.dumps(result, ensure_ascii=True, allow_nan=False))
    except Exception:
        print("Lord Vision OCR failed", file=sys.stderr)
        sys.exit(1)
