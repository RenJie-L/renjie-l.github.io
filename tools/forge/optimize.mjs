import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, weld, meshopt, simplify } from '@gltf-transform/functions';
import {
  MeshoptEncoder,
  MeshoptDecoder,
  MeshoptSimplifier,
} from 'meshoptimizer';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { basename, join } from 'node:path';
import process from 'node:process';

export async function optimize(bytes, ratio = 1) {
  await Promise.all([
    MeshoptEncoder.ready,
    MeshoptDecoder.ready,
    MeshoptSimplifier.ready,
  ]);
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'meshopt.encoder': MeshoptEncoder,
      'meshopt.decoder': MeshoptDecoder,
    });
  const doc = await io.readBinary(bytes);
  const nodes = doc.getRoot().listNodes();
  await doc.transform(dedup(), weld());
  if (ratio < 1)
    await doc.transform(
      simplify({ simplifier: MeshoptSimplifier, ratio, error: 0.005 }),
    );
  await doc.transform(meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  const data = await io.writeBinary(doc);
  return {
    data,
    report: {
      nodes: nodes.length,
      inputBytes: bytes.length,
      outputBytes: data.length,
      ratio,
    },
  };
}
if (import.meta.main) {
  const [out, ...files] = process.argv.slice(2);
  if (!files.length)
    throw Error(
      'Usage: npm run forge:optimize -- output-directory input.glb [...]',
    );
  await mkdir(out, { recursive: true });
  for (const file of files) {
    const source = await readFile(file);
    const reports = [];
    for (const [level, ratio] of [1, 0.5, 0.25].entries()) {
      const { data, report } = await optimize(source, ratio);
      const path = join(out, basename(file, '.glb') + '.lod' + level + '.glb');
      await writeFile(path, data, { flag: 'wx' });
      reports.push({ path, ...report });
    }
    await writeFile(
      join(out, basename(file) + '.json'),
      JSON.stringify(reports, null, 2),
      { flag: 'wx' },
    );
    console.table(reports);
  }
}
