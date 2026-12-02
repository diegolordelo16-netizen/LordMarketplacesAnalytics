"""Build a Windows executable for the in-process application's local worker protocol."""
import importlib.metadata
import json
import shutil
import subprocess
import sys
from pathlib import Path
root=Path(__file__).resolve().parent
repo=root.parents[2]
out=repo / "dist" / "local-agent" / "vision"
out.mkdir(parents=True,exist_ok=True)
subprocess.run([sys.executable,str(root/"prepare_models.py")],check=True)
subprocess.run([sys.executable,"-m","PyInstaller","--noconfirm","--clean","--onedir","--name","lord-ocr","--collect-all","rapidocr","--collect-all","onnxruntime","--collect-all","cv2","--distpath",str(out),"--workpath",str(repo/"build"/"lord-ocr"),"--specpath",str(repo/"build"),str(root/"worker.py")],check=True)
target=out/"lord-ocr"
for name in ["models.json","LICENSE","MODEL_LICENSES.md","NOTICE.md"]:
    shutil.copy2(root/name,target/name)
(target/"models").mkdir(exist_ok=True)
manifest=json.loads((root/"models.json").read_text(encoding="utf-8"))
for model in manifest["models"]:
    shutil.copy2(root/"models"/model["name"],target/"models"/model["name"])
if (root/"omni-runtime.json").is_file():
    for name in ["omni-runtime.json","omni-model.json","OMNIPARSER-LICENSE"]:
        shutil.copy2(root/name,target/name)
    shutil.copy2(root/"models"/"omni-detector.onnx",target/"models"/"omni-detector.onnx")
notices=target/"dependency-licenses"
notices.mkdir(exist_ok=True)
for dist in importlib.metadata.distributions():
    name=dist.metadata.get("Name","unknown")
    if not name.replace("-","").replace("_","").isalnum():
        continue
    for file in dist.files or []:
        if any(v in file.name.lower() for v in ("license","notice","copying")):
            path=Path(dist.locate_file(file))
            if path.is_file():
                dest=notices/name/str(file).replace("\\","_").replace("/","_")
                dest.parent.mkdir(parents=True,exist_ok=True)
                shutil.copy2(path,dest)
(target/"installed-dependencies.json").write_text(json.dumps({d.metadata.get("Name","unknown"):d.version for d in importlib.metadata.distributions()},indent=2),encoding="utf-8")
subprocess.run([sys.executable,str(root/"benchmark.py"),str(target/"lord-ocr.exe")],check=True)
if (root/"omni-runtime.json").is_file():
    subprocess.run([sys.executable,str(root/"benchmark_omni_onnx.py"),str(target/"lord-ocr.exe")],check=True)
