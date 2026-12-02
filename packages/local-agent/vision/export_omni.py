"""Build-time conversion of the verified MIT TorchScript detector to ONNX."""
import hashlib
import json
from pathlib import Path
import torch
import onnx
import onnxruntime as ort
import numpy as np

root=Path(__file__).resolve().parent
spec=json.loads((root/"omni-model.json").read_text(encoding="utf-8"))
source=root/"models"/spec["name"]
with source.open("rb") as f:
    if source.stat().st_size!=spec["size"] or hashlib.file_digest(f,"sha256").hexdigest()!=spec["sha256"]:
        raise ValueError("Unverified detector")
torch.set_num_threads(2)
model=torch.jit.load(str(source),map_location="cpu").eval()
target=root/"models"/"omni-detector.onnx"
torch.manual_seed(42)
sample=torch.rand(1,3,640,640)
names=["logits8","dist8","logits16","dist16","logits32","dist32"]
with torch.inference_mode(),torch.jit.optimized_execution(False):
    expected=model(sample)
    if len(expected)!=6:
        raise ValueError("Unexpected detector output")
    torch.onnx.export(model,sample,str(target),input_names=["image"],output_names=names,opset_version=17,dynamo=False)
onnx.checker.check_model(str(target))
session=ort.InferenceSession(str(target),providers=["CPUExecutionProvider"])
actual=session.run(names,{"image":sample.numpy()})
for a,b in zip(actual,expected):
    np.testing.assert_allclose(a,b.numpy(),rtol=.01,atol=.01)
with target.open("rb") as f:
    digest=hashlib.file_digest(f,"sha256").hexdigest()
(root/"omni-runtime.json").write_text(json.dumps({"name":target.name,"sha256":digest,"sourceSha256":spec["sha256"],"side":640,"size":target.stat().st_size,"license":"MIT"},indent=2),encoding="utf-8")
print("ONNX parity verified",target.stat().st_size,digest)
