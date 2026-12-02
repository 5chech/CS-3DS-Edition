"""Check the linked model registry and the gameplay metadata of the four shared models."""
from pathlib import Path
import runpy
import struct
import subprocess
import re

# Reuse the existing linked-engine harness and its initialized command system.
arm = runpy.run_path(str(Path(__file__).with_name("cs-controls-arm.py")))
call, text, put = (arm[key] for key in ("call", "text", "put"))
offset_text = subprocess.check_output([
    arm["prefix"] + "gdb.exe", "-nx", "-batch", str(arm["elf"]),
    "-ex", "p/x (unsigned)&((model_t *)0)->mempool"], text=True)
pool_offset = int(re.search(r"\$\d+ = (0x[0-9a-f]+)", offset_text)[1], 16)
root = Path("Half-Life/cstrike")
pairs = {"urban": "gign", "gsg9": "gign", "arctic": "leet", "guerilla": "terror"}

def path_for(name):
    return f"models/player/{name}/{name}.mdl"

def gameplay_data(path):
    data = (root / path).read_bytes()
    assert data[:4] == b"IDST" and struct.unpack_from("<i", data, 4)[0] == 10
    def table(field, stride):
        count, offset = struct.unpack_from("<ii", data, field)
        assert 0 < count and offset + count * stride <= len(data)
        return [data[i:i+stride] for i in range(offset, offset + count * stride, stride)]
    # Compare sequence labels, fps, flags, activities and frame counts; absolute
    # event and animation offsets can differ between otherwise compatible MDLs.
    sequences = [(row[:52], row[56:60]) for row in table(164, 176)]
    return (table(140, 112), table(156, 32), sequences), struct.unpack_from("<i", data, 188)[0]

saved = 0
for index, (variant, target) in enumerate(pairs.items(), start=1):
    variant_path, target_path = map(path_for, (variant, target))
    target_model = call("Mod_FindName", text(target_path), 1)
    assert target_model
    # Mark the representative resident. Real Mod_RegisterModel must then use
    # the loaded object without reopening a file for either resource index.
    put(target_model + pool_offset, 1)
    assert call("Mod_FindName", text(variant_path.upper().replace("/", "\\")), 0) == target_model
    assert call("Mod_RegisterModel", text(variant_path), index) == 1
    assert call("Mod_RegisterModel", text(target_path), index + 10) == 1
    assert call("Mod_Handle", index) == call("Mod_Handle", index + 10) == target_model
    before, cache_bytes = gameplay_data(variant_path)
    after, _ = gameplay_data(target_path)
    assert before == after, variant
    saved += cache_bytes
names = [path_for(n) for n in ("leet", "gign", "terror", "sas", "vip", "militia")]
assert (root / "models/player.mdl").read_bytes() == (root / path_for("gign")).read_bytes()
assert call("Mod_FindName", text("models/player.mdl"), 1) == call("Mod_FindName", text(path_for("gign")), 1)
names += [ "models/v_knife.mdl", "models/player/urban/extra.mdl"]
handles = [call("Mod_FindName", text(path), 1) for path in names]
assert len(set(handles)) == len(names)
print(f"PASS: four same-team aliases, indexed lookup, distinct unaffected models, compatible stock model metadata; {saved} resident cache bytes avoided")
