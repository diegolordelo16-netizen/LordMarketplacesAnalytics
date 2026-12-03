"""Real OCR/OmniParser + Qwen inference on synthetic PT-BR marketplace screens."""
import json, os, platform, subprocess, time, tempfile
from pathlib import Path
import psutil
from PIL import Image, ImageDraw, ImageFont
ROOT=Path(__file__).resolve().parents[1]
font=ImageFont.truetype("C:/Windows/Fonts/arial.ttf", 25)
cases=[
 ("listagem_padrao",True,["Produto","Preço","Estoque","Vendas"],True,"seller_listings"),
 ("listagem_rotulos_alternativos",True,["Produto","Estoque","Valor unitário","Disponibilidade"],True,"seller_listings"),
 ("listagem_sem_preco",True,["Produto","Estoque","Código interno","Disponibilidade"],True,"seller_listings"),
 ("painel_resumo",False,["Resumo","Visitas","Conversão","Receita"],False,"seller_dashboard"),
 ("formulario",False,["Nome","Descrição","Categoria","Salvar"],False,"seller_listings"),
 ("carregando",False,["Carregando"],False,"seller_listings"),
 ("pedidos_tabela",False,["Produto","Preço","Estoque","Pedidos"],True,"seller_orders"),
 ("publicidade_tabela",False,["Produto","Preço","Estoque","Vendas"],True,"seller_ads"),
 ("sessao_expirada",False,["Entrar","E-mail","Senha","Sessão expirada"],False,"login"),
]
results=[]
with tempfile.TemporaryDirectory() as tmp:
 for name,truth,labels,table,page_kind in cases:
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
  for enabled in ("on","off"):
   started=time.monotonic()
   p=subprocess.Popen(["node",str(ROOT/"dist/local-agent/director-qwen-benchmark.cjs"),str(path),page_kind,enabled],stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True)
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
   if p.returncode: raise RuntimeError(f"{name}/{enabled}: inference process failed: {stderr[-1000:]}")
   row=json.loads(stdout.strip());row.update(case=name,truth=truth,peakRssMiB=round(peak/1048576,1),elapsedMs=round((time.monotonic()-started)*1000))
   results.append(row)
def stats(rows,key):
 return dict(correct=sum(bool(r[key])==r["truth"] for r in rows),falsePositives=sum(bool(r[key]) and not r["truth"] for r in rows),count=len(rows))
summary={}
for enabled in (True,False):
 rows=[r for r in results if r["enabled"]==enabled]
 attempts=[r for r in rows if r["advice"]["attempted"]]
 summary["enabled" if enabled else "disabled"]=dict(baseline=stats(rows,"baseline"),consultant=stats(rows,"consultantClassification"),actionableDiagnosis=stats(rows,"diagnosis"),modelAttempts=len(attempts),validResponses=sum(r["advice"]["valid"] for r in attempts),meanInferenceMs=sum(r["advice"]["elapsedMs"] for r in attempts)/len(attempts) if attempts else None,meanCaseMs=sum(r["elapsedMs"] for r in rows)/len(rows),peakRssMiB=max(r["peakRssMiB"] for r in rows),broadHeuristicCalls=sum(r["legacyBroadAttempt"] for r in rows),potentialLocalCallsAvoided=sum(r["legacyBroadAttempt"] for r in rows)-len(attempts),actualExternalCallsAvoided=None)
report=dict(fixture="synthetic-pt-BR-not-real-store",platform=platform.platform(),cpuCount=os.cpu_count(),ramMiB=round(psutil.virtual_memory().total/1048576),summary=summary,cases=results)
out=ROOT/"director-qwen-results.json";out.write_text(json.dumps(report,indent=2),encoding="utf-8");print(json.dumps(report))
if not summary["enabled"]["validResponses"]: raise SystemExit("No valid Director advisor inference")
if summary["disabled"]["modelAttempts"]: raise SystemExit("Disabled Qwen was invoked")
if any(r["diagnosis"]!=r["baseline"] for r in results): raise SystemExit("Consultant changed actionable diagnosis")
if any(r["advice"]["attempted"] for r in results if r["pageKind"]!="seller_listings"): raise SystemExit("Non-listing model attempt")
if summary["enabled"]["consultant"]["falsePositives"]: raise SystemExit("False positive in synthetic advisor evaluation")
