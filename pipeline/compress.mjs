// Compress raw tile GLBs: weld + quantize + meshopt (EXT_meshopt_compression).
// data/build/tiles/*.glb -> web/public/tiles/*.glb
//   node compress.mjs [4_3_lod0.glb ...]   only these files (after build_tiles.py --only)
import { readdir, mkdir, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { weld, meshopt } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// 20 x 20 km (UTRECHT_HALF=10000) by default; another size has folders of its own (see config.py)
const suffix = (process.env.UTRECHT_HALF ?? '10000') === '10000' ? '' : `-${Math.round(2 * Number(process.env.UTRECHT_HALF) / 1000)}km`;
const SRC = path.join(root, `data/build${suffix}/tiles`);
const DST = path.join(root, `web/public/tiles${suffix}`);

await MeshoptEncoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });

await mkdir(DST, { recursive: true });
const only = process.argv.slice(2);
const files = only.length ? only : (await readdir(SRC)).filter((f) => f.endsWith('.glb'));
let inBytes = 0, outBytes = 0;
for (const f of files) {
  const doc = await io.read(path.join(SRC, f));
  await doc.transform(weld(), meshopt({ encoder: MeshoptEncoder, level: 'high' }));
  const out = path.join(DST, f);
  await io.write(out, doc);
  const a = (await stat(path.join(SRC, f))).size, b = (await stat(out)).size;
  inBytes += a; outBytes += b;
  console.log(`${f.padEnd(16)} ${(a / 1024).toFixed(0).padStart(6)} KB -> ${(b / 1024).toFixed(0).padStart(5)} KB`);
}
console.log(`total ${(inBytes / 1048576).toFixed(1)} MB -> ${(outBytes / 1048576).toFixed(1)} MB`);
