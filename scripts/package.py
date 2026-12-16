"""Rebuild the published extension and verify every member against the source manifest."""
from pathlib import Path
from hashlib import sha256
import json
import zipfile

root = Path(__file__).resolve().parents[1]
src = root / 'src'
expected = json.loads((root / 'scripts/release-files.json').read_text(encoding='utf-8'))
files = {p.relative_to(src).as_posix(): p.read_bytes() for p in sorted(src.rglob('*')) if p.is_file()}
if {name: sha256(body).hexdigest() for name, body in files.items()} != expected:
    raise SystemExit('Source differs from the reviewed release')
version = json.loads(files['manifest.json'])['version']
out = root / 'dist'
out.mkdir(exist_ok=True)
archive = out / f'plate-gate-{version}.zip'
with zipfile.ZipFile(archive, 'w', compression=zipfile.ZIP_DEFLATED, compresslevel=9) as z:
    for name, body in files.items():
        info = zipfile.ZipInfo(name, date_time=(1980, 1, 1, 0, 0, 0))
        info.compress_type = zipfile.ZIP_DEFLATED
        info.external_attr = 0o100644 << 16
        z.writestr(info, body, compresslevel=9)
with zipfile.ZipFile(archive) as z:
    if z.testzip() or z.namelist() != list(files) or any(z.read(k) != v for k, v in files.items()):
        raise SystemExit('ZIP verification failed')
print(sha256(archive.read_bytes()).hexdigest(), archive.name)
