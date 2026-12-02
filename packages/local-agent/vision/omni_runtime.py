"""Offline ONNX detector and OCR region fusion; no Torch dependency at runtime."""
import hashlib
import json
import math
from pathlib import Path
import numpy as np
from PIL import Image

def overlap(a,b):
    inter=max(0,min(a[2],b[2])-max(a[0],b[0]))*max(0,min(a[3],b[3])-max(a[1],b[1]))
    union=(a[2]-a[0])*(a[3]-a[1])+(b[2]-b[0])*(b[3]-b[1])-inter
    return inter/union if union>0 else 0

def decode(outputs,width,height,side=640):
    scale=min(side/width,side/height)
    left=(side-int(width*scale))//2
    top=(side-int(height*scale))//2
    candidates=[]
    if len(outputs)!=6:
        raise ValueError("Invalid detector outputs")
    for i,stride in enumerate((8,16,32)):
        logits,dist=outputs[2*i:2*i+2]
        if logits.ndim!=4 or logits.shape[0]!=1 or dist.shape!=(1,4,*logits.shape[2:]):
            raise ValueError("Invalid detector dimensions")
        scores=(1/(1+np.exp(-np.clip(logits[0],-60,60)))).max(axis=0)
        ys,xs=np.nonzero(scores>=.25)
        for y,x in zip(ys,xs):
            l,t,r,b=dist[0,:,y,x]
            coords=np.array([((x+.5-l)*stride-left)/scale,((y+.5-t)*stride-top)/scale,((x+.5+r)*stride-left)/scale,((y+.5+b)*stride-top)/scale])
            if not np.isfinite(coords).all() or not math.isfinite(float(scores[y,x])):
                continue
            coords=np.clip(coords,0,[width,height,width,height])/[width,height,width,height]
            if coords[2]<=coords[0] or coords[3]<=coords[1]:
                continue
            candidates.append((float(scores[y,x]),coords.tolist()))
    kept=[]
    for score,box in sorted(candidates,reverse=True)[:3000]:
        if not any(overlap(box,r["box"])>.7 for r in kept):
            kept.append({"box":box,"confidence":score})
        if len(kept)>=200:
            break
    return kept

def detect_onnx(image,root):
    import onnxruntime as ort
    root=Path(root)
    spec=json.loads((root/"omni-runtime.json").read_text(encoding="utf-8"))
    upstream=json.loads((root/"omni-model.json").read_text(encoding="utf-8"))
    path=root/"models"/"omni-detector.onnx"
    if spec["sourceSha256"]!=upstream["sha256"] or spec["name"]!=path.name or spec["side"]!=640 or spec["size"]!=path.stat().st_size:
        raise ValueError("Invalid detector manifest")
    with path.open("rb") as f:
        if hashlib.file_digest(f,"sha256").hexdigest()!=spec["sha256"]:
            raise ValueError("Invalid detector digest")
    width,height=image.size
    scale=min(640/width,640/height)
    resized=image.convert("RGB").resize((int(width*scale),int(height*scale)),Image.Resampling.LANCZOS)
    canvas=Image.new("RGB",(640,640),(114,114,114))
    canvas.paste(resized,((640-resized.width)//2,(640-resized.height)//2))
    tensor=np.asarray(canvas,dtype=np.float32).transpose(2,0,1)[None]/255
    opts=ort.SessionOptions()
    opts.intra_op_num_threads=2
    opts.inter_op_num_threads=1
    session=ort.InferenceSession(str(path),sess_options=opts,providers=["CPUExecutionProvider"])
    return decode(session.run(None,{"image":tensor}),width,height)

def fuse(regions,lines):
    result=[]
    for region in regions:
        x1,y1,x2,y2=region["box"]
        count=0
        for line in lines:
            if line["confidence"]<.8:
                continue
            x=sum(p[0] for p in line["box"])/4
            y=sum(p[1] for p in line["box"])/4
            if x1<=x<=x2 and y1<=y<=y2:
                count+=1
        result.append({**region,"textMatches":min(count,300)})
    return result
