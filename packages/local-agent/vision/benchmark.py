"""Actual inference on reproducible synthetic Portuguese dashboard images."""
import io
import json
import subprocess
import sys
import time
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).resolve().parent
font_path = Path("C:/Windows/Fonts/arial.ttf") if sys.platform == "win32" else Path("/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf")
font = ImageFont.truetype(str(font_path), 34)
expected = ["Produto", "Preço", "Estoque", "Vendas", "R$ 1.234,56", "Ação promocional"]
img = Image.new("RGB", (1000, 520), "white")
draw = ImageDraw.Draw(img)
for i, line in enumerate(expected):
    draw.text((40, 30+i*76), line, font=font, fill="black")
buf = io.BytesIO()
img.save(buf, format="PNG")
command = [sys.executable, str(root / "worker.py")] if len(sys.argv) == 1 else [sys.argv[1]]
start = time.monotonic()
run = subprocess.run(command, input=buf.getvalue(), capture_output=True, check=True, timeout=90)
result = json.loads(run.stdout)
observed = [v["text"] for v in sorted(result["lines"], key=lambda l: sum(p[1] for p in l["box"])/4)]
def distance(a,b):
    row=list(range(len(b)+1))
    for i,x in enumerate(a,1):
        next_row=[i]
        for j,y in enumerate(b,1):
            next_row.append(min(next_row[-1]+1,row[j]+1,row[j-1]+(x!=y)))
        row=next_row
    return row[-1]
truth=" ".join(expected)
actual=" ".join(observed)
cer=distance(truth,actual)/len(truth)
wer=distance(truth.split(),actual.split())/len(truth.split())
metrics={"fixture":"synthetic-pt-br-dashboard","cer":cer,"wer":wer,"exactNumeric": "R$1.234,56" in actual.replace(" ",""),"elapsedMs":round((time.monotonic()-start)*1000),"modelElapsedMs":result["elapsedMs"],"lines":len(observed)}
print(json.dumps(metrics))
if cer>0.20 or not metrics["exactNumeric"] or len(observed)<5:
    raise SystemExit("OCR precision regression")
