import { Document, NodeIO } from '@gltf-transform/core';
import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { mkdir, writeFile } from 'node:fs/promises';
import { optimize } from './optimize.mjs';

// Radial engine study. Dimensions in mm, converted to glTF metres once on export.
const doc = new Document();
const scene = doc.createScene('R7');
const buffer = doc.createBuffer();
const materials = new Map();
function metal(name, hex, metallic = 0.78, rough = 0.33) {
  const mat = doc
    .createMaterial(name)
    .setBaseColorFactor([...new T.Color(hex).toArray(), 1])
    .setMetallicFactor(metallic)
    .setRoughnessFactor(rough);
  materials.set(mat, []);
  return mat;
}
const alloy = metal('Alloy', 0xc4cbd1),
  steel = metal('Steel', 0x697582),
  dark = metal('Graphite', 0x232a34, 0.64),
  brass = metal('Brass', 0xe6ac5e, 0.77, 0.28),
  copper = metal('Copper', 0xbd693c),
  paint = metal('Enamel', 0xd94921, 0.42, 0.26),
  rubber = metal('Rubber', 0x171a20, 0.13, 0.6);
function add(mat, g, x = 0, y = 0, z = 0) {
  g.translate(x, y, z);
  g.deleteAttribute('uv');
  materials.get(mat).push(g.index ? g.toNonIndexed() : g);
}
function cyl(m, r, h, y, x = 0, z = 0, n = 48) {
  add(m, new T.CylinderGeometry(r, r, h, n), x, y, z);
}
function sleeve(m, outer, inner, h, y, zAxis = false) {
  const shape = new T.Shape();
  shape.absarc(0, 0, outer, 0, 2 * Math.PI, false);
  const hole = new T.Path();
  hole.absarc(0, 0, inner, 0, 2 * Math.PI, true);
  shape.holes.push(hole);
  const geo = new T.ExtrudeGeometry(shape, {
    depth: h,
    bevelEnabled: false,
    curveSegments: 28,
  }).translate(0, 0, -h / 2);
  if (zAxis) add(m, geo, 0, 0, y);
  else add(m, geo.rotateX(-Math.PI / 2), 0, y);
}
function zc(m, r, h, z, x = 0, y = 0, n = 64) {
  add(m, new T.CylinderGeometry(r, r, h, n).rotateX(Math.PI / 2), x, y, z);
}
function ring(m, r, t, z) {
  add(m, new T.TorusGeometry(r, t, 10, 80), 0, 0, z);
}
function tube(m, r, ...points) {
  add(
    m,
    new T.TubeGeometry(
      new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p))),
      32,
      r,
      12,
    ),
  );
}
function bolts(r, z, n, size) {
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n,
      x = r * Math.cos(a),
      y = r * Math.sin(a);
    zc(dark, size * 1.26, 3, z, x, y, 16);
    zc(alloy, size, 7, z + 4, x, y, 6);
    zc(steel, size * 0.48, 1, z + 8, x, y, 6);
  }
}
function finish(code, cn, en, offset, count = 1) {
  const mesh = doc.createMesh(code);
  for (const [material, geos] of materials) {
    if (!geos.length) continue;
    const geo = mergeGeometries(geos).scale(0.001, 0.001, 0.001);
    const primitive = doc.createPrimitive().setMaterial(material);
    for (const attr of ['position', 'normal']) {
      primitive.setAttribute(
        attr.toUpperCase(),
        doc
          .createAccessor()
          .setType('VEC3')
          .setArray(geo.getAttribute(attr).array)
          .setBuffer(buffer),
      );
    }
    mesh.addPrimitive(primitive);
    geos.length = 0;
  }
  for (let i = 0; i < count; i++) {
    const suffix = count === 1 ? '' : ' ' + String(i + 1).padStart(2, '0');
    const q = new T.Quaternion().setFromAxisAngle(
      new T.Vector3(0, 0, 1),
      (-i * 2 * Math.PI) / count,
    );
    scene.addChild(
      doc
        .createNode(code + suffix.trim())
        .setMesh(mesh)
        .setRotation(q.toArray())
        .setExtras({
          cn: cn + suffix,
          en: en + suffix,
          offset: new T.Vector3(...offset)
            .multiplyScalar(0.001)
            .applyQuaternion(q)
            .toArray(),
        }),
    );
  }
}
// Rear case and collector
zc(steel, 155, 83, -110);
zc(dark, 161, 12, -142);
zc(alloy, 140, 20, -154);
zc(steel, 95, 46, -183);
ring(copper, 210, 19, -143);
ring(brass, 154, 4, -148);
bolts(126, -169, 18, 7);
finish('A01', '后机匣与集气环', 'Rear case', [0, 0, -175]);
sleeve(steel, 178, 151, 148, 0, true);
zc(dark, 152, 8, -65);
zc(steel, 86, 113, 0);
zc(brass, 48, 142, 0);
bolts(66, 59, 12, 7);
for (const z of [-70, 65, 76]) zc(alloy, 187, 7, z);
zc(dark, 180, 5, 72);
bolts(172, 81, 28, 6);
finish('A02', '曲轴箱', 'Crankcase', [0, 0, 0]);
// Front cover and machined drive hub
zc(dark, 155, 12, 86);
add(
  paint,
  new T.CylinderGeometry(100, 153, 63, 80).rotateX(Math.PI / 2),
  0,
  0,
  118,
);
for (let i = 0; i < 14; i++) {
  const a = (i * Math.PI) / 7;
  add(
    paint,
    new RoundedBoxGeometry(11, 59, 15, 1, 3)
      .rotateX(-0.86)
      .translate(0, 125, 118)
      .rotateZ(a),
  );
}
ring(alloy, 151, 5, 93);
zc(paint, 103, 16, 150);
ring(dark, 98, 4, 160);
zc(steel, 94, 11, 165);
bolts(82, 171, 14, 6);
finish('A03', '前端盖', 'Front cover', [0, 0, 115]);
zc(brass, 64, 18, 177);
zc(steel, 55, 54, 204);
for (const z of [190, 198, 206, 214]) ring(alloy, 55, 2, z);
zc(dark, 81, 9, 232);
zc(alloy, 82, 12, 241);
bolts(66, 248, 8, 7);
zc(steel, 41, 27, 258, 0, 0, 12);
zc(brass, 35, 14, 277, 0, 0, 6);
zc(dark, 21, 3, 285);
ring(alloy, 22, 2, 286);
finish('A04', '输出轴与法兰', 'Drive flange', [0, 0, 265]);
// Seven identical finned barrels share a single glTF mesh.
sleeve(steel, 69, 53, 154, 252);
sleeve(dark, 82, 53, 18, 180);
sleeve(alloy, 83, 53, 7, 192);
sleeve(copper, 73, 53, 6, 199);
for (let i = 0; i < 15; i++)
  sleeve(i % 4 === 0 ? alloy : steel, 82 - i * 0.35, 68, 4, 206 + i * 8);
sleeve(dark, 75, 53, 8, 325);
for (const s of [-1, 1]) {
  cyl(steel, 5, 134, 258, 60 * s, 50, 12);
  cyl(alloy, 9, 12, 202, 60 * s, 50, 6);
}
finish('B', '气缸体', 'Barrel', [0, 108, 0], 7);
cyl(steel, 80, 73, 363);
for (let i = 0; i < 7; i++) cyl(alloy, 91, 4, 333 + 10 * i);
for (const s of [-1, 1]) {
  add(
    dark,
    new RoundedBoxGeometry(79, 48, 127, 2, 13).rotateZ(-s * 0.24),
    s * 47,
    401,
    0,
  );
  add(
    paint,
    new RoundedBoxGeometry(75, 46, 118, 3, 15).rotateZ(-s * 0.24),
    s * 48,
    410,
    0,
  );
  zc(steel, 25, 9, 61, s * 49, 406, 28);
  zc(alloy, 19, 7, 68, s * 49, 406, 28);
  zc(dark, 11, 6, 74, s * 49, 406, 6);
  cyl(alloy, 7, 136, 265, s * 46, 82, 16);
  cyl(brass, 11, 22, 207, s * 46, 82, 12);
  cyl(brass, 10, 22, 315, s * 46, 82, 12);
  tube(steel, 7, [s * 46, 321, 82], [s * 51, 357, 86], [s * 50, 385, 69]);
  tube(steel, 8, [s * 46, 202, 82], [s * 52, 156, 94], [s * 65, 124, 105]);
}
zc(brass, 13, 26, 94, 0, 359, 6);
zc(rubber, 9, 16, 113, 0, 359, 12);
tube(rubber, 4, [0, 359, 118], [0, 351, 137], [-17, 245, 115], [-28, 140, 112]);
finish('C', '缸盖与推杆', 'Cylinder head', [0, 242, 55], 7);
tube(
  copper,
  20,
  [65, 362, -12],
  [116, 348, -28],
  [126, 290, -75],
  [102, 220, -142],
  [74, 198, -143],
);
tube(
  steel,
  17,
  [-30, 350, -60],
  [-42, 342, -150],
  [-21, 250, -181],
  [0, 122, -118],
);
cyl(brass, 24, 14, 309, 125, -60, 24);
finish('D', '进排气管', 'Manifold', [83, 124, -130], 7);

// Simplified piston and rod set. Only the barrel bore is cut through.
cyl(alloy, 50, 52, 268);
for (const y of [277, 283, 289]) cyl(dark, 51, 3, y);
add(brass, new RoundedBoxGeometry(25, 167, 16, 1, 3), 0, 166, 0);
zc(steel, 21, 66, 0, 0, 254, 32);
zc(brass, 12, 72, 0, 0, 254, 32);
zc(steel, 23, 70, 0, 0, 100, 32);
zc(brass, 12, 73, 0, 0, 100, 32);
finish('E', '活塞与连杆', 'Piston and rod', [0, 64, 180], 7);
const out = 'public/assets/forge3d';
await mkdir(out, { recursive: true });
const bytes = await new NodeIO().writeBinary(doc);
const { data, report } = await optimize(bytes);
await writeFile(out + '/r7.glb', data);
console.table(report);
