"""把 glb 内嵌贴图缩到指定边长并重编码为 JPEG，重写 bufferView 偏移。
由 tools/prepare_glb.mjs 调用；需要 Pillow（pip install pillow）。

用法：python tools/shrink_textures.py in.glb [maxSide] [quality]
就地覆盖 in.glb。
"""
import json
import struct
import sys
import io
from PIL import Image

src = sys.argv[1]
max_side = int(sys.argv[2]) if len(sys.argv) > 2 else 1024
quality = int(sys.argv[3]) if len(sys.argv) > 3 else 88

b = open(src, 'rb').read()
off = 12
chunks = []
while off < len(b):
    clen, ctype = struct.unpack('<II', b[off:off + 8])
    chunks.append((ctype, b[off + 8:off + 8 + clen]))
    off += 8 + clen
if len(chunks) < 2:
    print('  glb 没有 BIN 块，跳过贴图处理')
    sys.exit(0)

j = json.loads(chunks[0][1].decode('utf-8'))
bin_ = chunks[1][1]

img_views = {im['bufferView']: i for i, im in enumerate(j.get('images', [])) if 'bufferView' in im}
if not img_views:
    print('  没有内嵌贴图，跳过')
    sys.exit(0)

new_bin = bytearray()
saved = 0
for vi, bv in enumerate(j.get('bufferViews', [])):
    start = bv.get('byteOffset', 0)
    data = bin_[start:start + bv['byteLength']]
    if vi in img_views:
        try:
            img = Image.open(io.BytesIO(data))
            if max(img.size) > max_side:
                k = max_side / max(img.size)
                img = img.resize((max(1, int(img.width * k)), max(1, int(img.height * k))), Image.LANCZOS)
            if img.mode not in ('RGB', 'L'):
                img = img.convert('RGB')
            buf = io.BytesIO()
            img.save(buf, format='JPEG', quality=quality, optimize=True)
            saved += len(data) - len(buf.getvalue())
            data = buf.getvalue()
            j['images'][img_views[vi]]['mimeType'] = 'image/jpeg'
            print(f"  贴图 {img.width}x{img.height}  {bv['byteLength']/1024:.0f} KB → {len(data)/1024:.0f} KB")
        except Exception as e:
            print('  贴图处理失败，保留原样:', e)

    while len(new_bin) % 4:
        new_bin.append(0)
    bv['byteOffset'] = len(new_bin)
    bv['byteLength'] = len(data)
    new_bin.extend(data)

while len(new_bin) % 4:
    new_bin.append(0)
j['buffers'] = [{'byteLength': len(new_bin)}]

js = json.dumps(j, separators=(',', ':')).encode('utf-8')
while len(js) % 4:
    js += b' '
total = 12 + 8 + len(js) + 8 + len(new_bin)
out = bytearray()
out += struct.pack('<III', 0x46546C67, 2, total)
out += struct.pack('<II', len(js), 0x4E4F534A) + js
out += struct.pack('<II', len(new_bin), 0x004E4942) + bytes(new_bin)
open(src, 'wb').write(out)
print(f"  体积 {len(b)/1048576:.2f} MB → {len(out)/1048576:.2f} MB")
