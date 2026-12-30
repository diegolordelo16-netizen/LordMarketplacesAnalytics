"""Reconstruct only the benchmark's synthetic listagem_sem_preco fixture."""
import subprocess, tempfile
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont
ROOT=Path(__file__).resolve().parents[1]
font=ImageFont.truetype("C:/Windows/Fonts/arial.ttf",25)
with tempfile.TemporaryDirectory() as tmp:
    image=Image.new("RGB",(1000,600),"white"); d=ImageDraw.Draw(image)
    d.text((30,20),"Central do vendedor",font=font,fill="black")
    for j,label in enumerate(["Produto","Estoque","Código interno","Disponibilidade"]):
        x,y=30+j*240,90
        d.rectangle((x,y,x+215,y+55),outline="#334155",width=2)
        d.text((x+6,y+10),label,font=font,fill="black")
    for i in range(4):
        for j in range(4):
            x,y=30+j*240,160+i*90
            d.rectangle((x,y,x+215,y+65),outline="#64748b",width=2)
            d.text((x+5,y+12),["Item exemplo","15","A001","Ativo"][j],font=font,fill="black")
    path=Path(tmp)/"listagem_sem_preco.png"; image.save(path)
    subprocess.run(["node",str(ROOT/"dist/local-agent/qwen-native-diagnostic.cjs"),str(path),str(ROOT/"qwen-native-diagnostic-results.json")],check=True,timeout=800)
