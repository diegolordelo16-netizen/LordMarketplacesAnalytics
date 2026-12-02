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
shutil.copytree(root/"models",target/"models",dirs_exist_ok=True)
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
