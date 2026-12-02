"""Benchmark the converted detector and its actual inference in the packaged worker."""
import io
import json
import subprocess
import sys
import time
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
from omni_runtime import detect_onnx,overlap,fuse
from worker import recognize
root=Path(__file__).resolve().parent
font=ImageFont.truetype("C:/Windows/Fonts/arial.ttf" if sys.platform=="win32" else "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",25)
image=Image.new("RGB",(960,720),"#f6f7fa")
draw=ImageDraw.Draw(image)
truth=[(30,90,250,145),(30,165,250,220),(30,240,250,295),(310,90,600,145),(650,90,890,145)]
for rect,label in zip(truth,["Vendas","Anúncios","Estoque","Últimos 30 dias","Pesquisar"]):
    draw.rounded_rectangle(rect,8,fill="white",outline="#758398",width=2)
    draw.text((rect[0]+12,rect[1]+12),label,font=font,fill="#172538")
draw.text((310,220),"Relatório de vendas",font=font,fill="#172538")
draw.text((310,280),"R$ 1.234,56",font=font,fill="#172538")
buf=io.BytesIO()
image.save(buf,format="PNG")
start=time.monotonic()
if len(sys.argv)>1:
    result=json.loads(subprocess.run([sys.argv[1],"--omni"],input=buf.getvalue(),capture_output=True,timeout=90,check=True).stdout)
    if result.get("detectorStatus")!="OK":
        raise RuntimeError("Bundled detector unavailable")
    regions=result["regions"]
else:
    regions=fuse(detect_onnx(image,root),recognize(buf.getvalue())["lines"])
boxes=[[a/960,b/720,c/960,d/720] for a,b,c,d in truth]
matched=sum(any(overlap(t,r["box"])>=.3 for r in regions) for t in boxes)
metrics={"fixture":"synthetic-pt-br-gui","detected":len(regions),"targetHits":matched,"targets":len(truth),"recallAtIoU03":matched/len(truth),"elapsedMs":round((time.monotonic()-start)*1000),"textAssociated":sum(r["textMatches"]>0 for r in regions)}
print(json.dumps(metrics))
if matched<1 or not regions:
    raise RuntimeError("Detector did not ground any annotated control")
