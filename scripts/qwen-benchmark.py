"""Real OCR/OmniParser + Qwen inference on synthetic PT-BR marketplace screens."""
import json, os, platform, subprocess, time, tempfile
from pathlib import Path
import psutil
from PIL import Image, ImageDraw, ImageFont
ROOT=Path(__file__).resolve().parents[1]
font=ImageFont.truetype("C:/Windows/Fonts/arial.ttf", 25)
cases=[
 ("listagem_padrao",True,["Produto","Preço","Estoque","Vendas"],True),
 ("listagem_rotulos_alternativos",True,["Produto","Estoque","Valor unitário","Disponibilidade"],True),
 ("listagem_sem_preco",True,["Produto","Estoque","Código interno","Disponibilidade"],True),
 ("painel_resumo",False,["Resumo","Visitas","Conversão","Receita"],False),
 ("formulario",False,["Nome","Descrição","Categoria","Salvar"],False),
 ("carregando",False,["Carregando"],False),
]
results=[]
with tempfile.TemporaryDirectory() as tmp:
 for name,truth,labels,table in cases:
  image=Image.new("RGB",(1000,600),"white"); d=ImageDraw.Draw(image)
  d.text((30,20),"Central do vendedor",font=font,fill="black")
  for j,label in enumerate(labels):
   x=30+j*240 if table else 40
   y=90 if table else 90+j*100
   d.rectangle((x,y,x+215,y+55),outline="#334155",width=2)
   d.text((x+6,y+10),label,font=font,fill="black")
  if table:
   for i in range(4):
    for j in range(4):
     x,y=30+j*240,160+i*90
     d.rectangle((x,y,x+215,y+65),outline="#64748b",width=2)
     d.text((x+5,y+12),(["Item exemplo","15","A001","Ativo"] if name=="listagem_sem_preco" else ["Item exemplo","R$ 25,00","15","8"])[j],font=font,fill="black")
  path=Path(tmp)/(name+".png");image.save(path)
  started=time.monotonic()
  p=subprocess.Popen(["node",str(ROOT/"dist/local-agent/qwen-benchmark.cjs"),str(path)],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
  proc=psutil.Process(p.pid);peak=0
  while p.poll() is None:
   try:
    peak=max(peak,sum(c.memory_info().rss for c in [proc]+proc.children(recursive=True) if c.is_running()))
   except (psutil.NoSuchProcess,psutil.AccessDenied): pass
   if time.monotonic()-started>180:
    for child in proc.children(recursive=True):
     try: child.kill()
     except psutil.NoSuchProcess: pass
    p.kill()
   time.sleep(.1)
  stdout,stderr=p.communicate()
  if p.returncode: raise RuntimeError(f"{name}: inference process failed: {stderr[-1000:]}")
  row=json.loads(stdout.strip());row.update(case=name,truth=truth,peakRssMiB=round(peak/1048576,1),elapsedMs=round((time.monotonic()-started)*1000))
  results.append(row)
def stats(key):
 return dict(correct=sum(bool(r[key])==r["truth"] for r in results),falsePositives=sum(bool(r[key]) and not r["truth"] for r in results),count=len(results))
report=dict(fixture="synthetic-pt-BR-not-real-store",platform=platform.platform(),cpuCount=os.cpu_count(),ramMiB=round(psutil.virtual_memory().total/1048576),baseline=stats("baseline"),combined=stats("combined"),modelAttempts=sum(r["attempted"] for r in results),validResponses=sum(r["validResponse"] for r in results),potentialFallbacksAvoided=sum(not r["baseline"] and bool(r["combined"]) and r["truth"] for r in results),actualGeminiCallsAvoided=None,cases=results)
out=ROOT/"qwen-benchmark-results.json";out.write_text(json.dumps(report,indent=2),encoding="utf-8");print(json.dumps(report))
if not report["modelAttempts"] or not report["validResponses"]: raise SystemExit("No valid local model inference; pilot not validated")
