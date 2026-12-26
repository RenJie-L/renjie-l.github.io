import process from 'node:process';
import { NodeIO } from '@gltf-transform/core';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import sharp from 'sharp';
import { optimize } from '../optimize.mjs';

const names = {
  A: [
    'Load drum',
    'Intake gallery',
    'Service bay',
    'Connecting bridge',
    'Foundation ring',
    'Tunnel portal',
    'Freight line and heat exchangers',
    'Transfer crane',
    'Dispatch tower',
  ],
  B: [
    'Bearing collar',
    'Throat liner',
    'Nozzle cassette',
    'Retaining plate',
    'Circumferential piping',
    'Catwalk',
    'Control deck',
    'Observation windows',
    'Confinement rings',
    'Guide tubes',
  ],
  C: ['Main saddle', 'Hinge lock', 'Cooling main and beacons'],
  D: [
    'Load truss',
    'Armour deck',
    'Hydraulic drive',
    'Cable gallery',
    'Pipe supports',
    'Service hatches',
    'Power station',
    'Incline railway',
    'Ventilation shaft',
    'Heavy lift crane',
    'Maintenance floors',
  ],
  E: ['Anchor', 'Intake louvres', 'Ice ramp', 'Freight yard'],
};
// Radial distance and elevation of the exploded pose in studio units.
const poses = {
  A: [
    [0, 0],
    [0, 14],
    [9, 7],
    [22, -6],
    [0, -18],
    [6, -15],
    [25, 1],
    [29, 23],
    [2, 20],
  ],
  B: [
    [0, 34],
    [0, 57],
    [13, 69],
    [0, 45],
    [9, 27],
    [22, 54],
    [0, 49],
    [12, 39],
    [0, 67],
    [24, 78],
  ],
  C: [
    [25, 22],
    [34, 29],
    [30, 35],
  ],
  D: [
    [29, 0],
    [30, 12],
    [29, 24],
    [31, 18],
    [27, 30],
    [34, 34],
    [41, -5],
    [36, 27],
    [31, 23],
    [5, 36],
    [24, -12],
  ],
  E: [
    [43, -5],
    [50, 4],
    [59, 11],
    [32, -23],
  ],
};
const dir = process.argv[2];
const io = new NodeIO();
const doc = await io.read(join(dir, 'web.glb'));
const texture = doc
  .createTexture('Plate')
  .setImage(
    await sharp(await readFile(join(dir, 'plate.png')))
      .jpeg({ quality: 89 })
      .toBuffer(),
  )
  .setMimeType('image/jpeg');
doc.getRoot().listMaterials()[0].setBaseColorTexture(texture);
const scale = 20;
for (const node of doc.getRoot().listNodes()) {
  const [id, name] = node.getName().split('_');
  const key = id[0],
    i = Number(id.slice(1, 3)) - 1;
  const [distance, y] = poses[key][i];
  const suffix = id.includes('-') ? ' ' + id.split('-')[1] : '';
  const [x, , z] = node.getTranslation();
  const a =
    key === 'A' && i === 8
      ? -Math.PI / 7
      : key === 'D' && i === 9
        ? (Math.PI * 2) / 7
        : Math.atan2(x, z);
  const offset = [Math.sin(a) * distance, y, Math.cos(a) * distance].map(
    (v) => v * scale,
  );
  node
    .setName(id)
    .setExtras({ cn: name + suffix, en: names[key][i] + suffix, offset });
  node.setTranslation(node.getTranslation().map((v) => v * scale));
  node.setScale([scale, scale, scale]);
}
const { data, report } = await optimize(await io.writeBinary(doc));
await writeFile(
  new URL('../../../public/assets/forge3d/pe01.glb', import.meta.url),
  data,
);
console.log(report);
