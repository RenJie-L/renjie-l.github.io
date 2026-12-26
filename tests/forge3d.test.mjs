import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
import test from 'node:test';
import { Vector3, Plane, Mesh, BoxGeometry, Triangle } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { pins, plates, travel } from '../src/scripts/forge3d/catalogue.ts';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import {
  measure,
  section,
  cutTriangle,
  summarize,
} from '../src/scripts/forge3d/geometry.ts';

test('measurements use millimetres, degrees and square millimetres', () => {
  const a = new Vector3(),
    b = new Vector3(0.3, 0, 0),
    c = new Vector3(0.3, 0.4, 0);
  assert.equal(measure('distance', [a, c]), 500);
  assert.equal(measure('height', [a, c], new Vector3(1, 0, 0)), 300);
  assert.equal(measure('angle', [a, b, c]), 90);
  assert.ok(Number.isNaN(measure('angle', [b, b, c])));
  assert.equal(measure('area', [a, b, c]), 60000);
  assert.equal(measure('area', [c, b, a]), 60000);
});
test('BVH sections respect nonuniform scaling and translation', () => {
  const mesh = new Mesh(new BoxGeometry());
  mesh.geometry.boundsTree = new MeshBVH(mesh.geometry);
  mesh.position.set(4, 1, 2);
  mesh.scale.set(2, 3, 4);
  mesh.updateMatrixWorld();
  const cut = new Plane(new Vector3(0, 0, 1), -2);
  const { points, path } = section([mesh], cut, 'z');
  assert.equal(points.length, 48);
  assert.ok(path.startsWith('M'));
  for (let i = 2; i < points.length; i += 3) assert.equal(points[i], 2);
  assert.equal(
    section([mesh], new Plane(new Vector3(0, 0, 1), -8), 'z').path,
    '',
  );
  const tri = new Triangle(
    new Vector3(0, 0, 2),
    new Vector3(0, 1, 2),
    new Vector3(1, 1, 2),
  );
  cutTriangle(tri, cut, () => assert.fail('coplanar face emitted a segment'));
});
test('percentile uses nearest rank without changing the frame sequence', () => {
  const samples = [110, ...Array(19).fill(10)];
  assert.deepEqual(summarize(samples), { fps: 66.7, p95: 10 });
  assert.equal(samples[0], 110);
});
test('optimized R7 preserves stable assembly IDs, transforms and shared meshes', async () => {
  const bytes = await readFile('public/assets/forge3d/r7.glb');
  const { scene } = await new GLTFLoader()
    .setMeshoptDecoder(MeshoptDecoder)
    .parseAsync(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length),
      '',
    );
  assert.equal(new Set(scene.children.map((c) => c.name)).size, 32);
  assert.equal(
    scene.getObjectByName('B01').children[0].geometry,
    scene.getObjectByName('B02').children[0].geometry,
  );
  for (const { id } of pins) assert.ok(scene.getObjectByName(id));
  for (const plate of plates) {
    for (const id of plate.parts) {
      assert.equal(id[0], plate.group);
      assert.ok(scene.getObjectByName(id));
    }
  }
  for (const part of scene.children) {
    assert.ok(part.userData.cn && part.userData.en);
    assert.equal(part.userData.offset.length, 3);
  }
});
test('production routes link the assembly inspector from both locales', async () => {
  for (const asset of ['cover.webp', 'r7.glb']) {
    const path = 'assets/forge3d/' + asset;
    assert.deepEqual(
      await readFile('dist/' + path),
      await readFile('public/' + path),
    );
  }
  for (const prefix of ['', 'en/']) {
    const path = '/' + prefix + 'experiments/forge3d';
    for (const page of ['', 'projects/']) {
      const html = await readFile(
        'dist/' + prefix + page + 'index.html',
        'utf8',
      );
      assert.ok(html.includes(path));
    }
    const html = await readFile('dist' + path + '/index.html', 'utf8');
    assert.match(html, /Forge3D/);
    assert.match(html, /astro-island/);
  }
});

test('exploded view progresses monotonically and preserves assembled and fully extended poses', () => {
  for (const id of ['A03', 'A04', 'B01', 'E01', 'M1']) {
    assert.equal(travel(id, 0), 0);
    assert.equal(travel(id, 1), 1);
    for (let step = 1; step <= 100; step++)
      assert.ok(travel(id, step / 100) >= travel(id, (step - 1) / 100));
  }
  assert.ok(travel('A04', 0.5) > travel('A03', 0.5));
  assert.equal(travel('M1', 0.5), 0.5);
});
