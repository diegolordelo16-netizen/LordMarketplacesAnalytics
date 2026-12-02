"""Actual CPU model smoke and annotated synthetic GUI detection benchmark."""
import io
import json
import time
from PIL import Image, ImageDraw, ImageFont
from omni_detector import detect,fuse_regions,iou
from worker import recognize
img=Image.new("RGB",(960,720),"#f6f7fa")
draw=ImageDraw.Draw(img)
font=ImageFont.truetype("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",25)
targets=[(30,90,250,145),(30,165,250,220),(30,240,250,295),(310,90,600,145),(650,90,890,145)]
labels=["Vendas","Anúncios","Estoque","Últimos 30 dias","Pesquisar"]
for rect,label in zip(targets,labels):
    draw.rounded_rectangle(rect,8,fill="white",outline="#758398",width=2)
    draw.text((rect[0]+12,rect[1]+12),label,fill="#172538",font=font)
draw.text((310,220),"Relatório de vendas",font=font,fill="#172538")
draw.text((310,280),"R$ 1.234,56",font=font,fill="#172538")
buf=io.BytesIO()
img.save(buf,format="PNG")
start=time.monotonic()
regions=detect(img)
elapsed=round((time.monotonic()-start)*1000)
ocr=recognize(buf.getvalue())
fused=fuse_regions(regions,ocr["lines"])
truth=[[x/960,y/720,z/960,w/720] for x,y,z,w in targets]
hits=sum(any(iou(box,r["box"])>=.3 for r in regions) for box in truth)
metrics={"fixture":"synthetic analytical GUI","detections":len(regions),"targetHits":hits,"targets":len(truth),"recallAtIoU03":hits/len(truth),"elapsedMs":elapsed,"ocrAssociatedRegions":sum(bool(r["ocrLabels"]) for r in fused)}
print(json.dumps(metrics))
if not regions or hits<1 or not all(r["requiresDomVerification"] for r in fused):
    raise SystemExit("Visual grounding benchmark failed")
