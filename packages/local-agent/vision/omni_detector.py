"""Original Lord Vision adapter for Microsoft's MIT icon_detect_v3 TorchScript weights.
Outputs candidates, not commands; never executes or authorizes a UI action.
"""
import hashlib
import json
from pathlib import Path
import numpy as np
from PIL import Image

ROOT=Path(__file__).resolve().parent

def detect(image):
    import torch
    spec=json.loads((ROOT/"omni-model.json").read_text(encoding="utf-8"))
    path=ROOT/"models"/spec["name"]
    with path.open("rb") as stream:
        if path.stat().st_size!=spec["size"] or hashlib.file_digest(stream,"sha256").hexdigest()!=spec["sha256"]:
            raise ValueError("Unverified visual detector")
    width,height=image.size
    if not 0<width<=1280 or not 0<height<=1280 or width*height>921600:
        raise ValueError("Unsupported image size")
    torch.set_num_threads(2)
    model=torch.jit.load(str(path),map_location="cpu").eval()
    side=1280
    scale=min(side/width,side/height)
    canvas=Image.new("RGB",(side,side),(114,114,114))
    resized=image.convert("RGB").resize((round(width*scale),round(height*scale)),Image.Resampling.BILINEAR)
    canvas.paste(resized,(0,0))
    x=torch.from_numpy(np.array(canvas,dtype=np.float32)).permute(2,0,1).unsqueeze(0)/255.0
    with torch.inference_mode(),torch.jit.optimized_execution(False):
        outputs=model(x)
    if len(outputs)!=6:
        raise ValueError("Unexpected detector outputs")
    candidates=[]
    for index,stride in enumerate((8,16,32)):
        scores=outputs[index*2].sigmoid().detach().cpu().numpy()[0,0]
        distances=outputs[index*2+1].detach().cpu().numpy()[0]
        if scores.ndim!=2 or distances.shape!=(4,*scores.shape):
            raise ValueError("Unexpected detector head")
        ys,xs=np.nonzero(scores>=0.05)
        for y,x in zip(ys,xs):
            l,t,r,b=distances[:,y,x]
            rect=np.array([(x+.5-l)*stride,(y+.5-t)*stride,(x+.5+r)*stride,(y+.5+b)*stride],dtype=float)/scale
            if not np.isfinite(rect).all():
                continue
            rect=np.clip(rect,0,[width,height,width,height])/[width,height,width,height]
            if rect[2]-rect[0]<.003 or rect[3]-rect[1]<.003:
                continue
            candidates.append((float(scores[y,x]),rect.tolist()))
    candidates.sort(key=lambda v:v[0],reverse=True)
    kept=[]
    for score,rect in candidates[:3000]:
        if any(iou(rect,v["box"])>.45 for v in kept):
            continue
        kept.append({"confidence":score,"box":rect,"kind":"interactive_candidate"})
        if len(kept)>=200:
            break
    return kept

def iou(a,b):
    intersection=max(0,min(a[2],b[2])-max(a[0],b[0]))*max(0,min(a[3],b[3])-max(a[1],b[1]))
    union=(a[2]-a[0])*(a[3]-a[1])+(b[2]-b[0])*(b[3]-b[1])-intersection
    return intersection/union if union>0 else 0.0

def fuse_regions(regions,ocr_lines):
    """Associate OCR by containment. Labels remain untrusted, with no executable action."""
    fused=[]
    for region in regions:
        x1,y1,x2,y2=region["box"]
        labels=[]
        for line in ocr_lines:
            if line["confidence"]<.8:
                continue
            x=sum(p[0] for p in line["box"])/4
            y=sum(p[1] for p in line["box"])/4
            if x1<=x<=x2 and y1<=y<=y2:
                labels.append(line["text"][:100])
        fused.append({**region,"ocrLabels":labels[:8],"requiresDomVerification":True})
    return fused
