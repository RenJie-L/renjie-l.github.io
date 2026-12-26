import * as T from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { summarize } from './geometry';

export type LabConfig = {
  side: number;
  instanced: boolean;
  lod: boolean;
  cull: boolean;
};
export type Result = ReturnType<typeof summarize> &
  LabConfig & {
    calls: number;
    triangles: number;
    width: number;
    height: number;
    geometryBytes: number;
  };

function fastener(n: number) {
  const segments = [
    new T.CylinderGeometry(0.19, 0.19, 0.45, n).translate(0, 0.225, 0),
    new T.CylinderGeometry(0.38, 0.38, 0.07, n).translate(0, 0.48, 0),
    new T.CylinderGeometry(0.32, 0.32, 0.24, 6).translate(0, 0.63, 0),
    new T.TorusGeometry(0.18, 0.025, 5, n)
      .rotateX(Math.PI / 2)
      .translate(0, 0.756, 0),
  ];
  const geo = mergeGeometries(segments);
  segments.forEach((g) => g.dispose());
  return geo;
}
export class Lab {
  root = new T.Group();
  private high = fastener(32);
  private low = new T.CylinderGeometry(0.32, 0.22, 0.8, 6).translate(0, 0.4, 0);
  private material = new T.MeshStandardMaterial({
    color: 0x98a6bc,
    metalness: 0.68,
    roughness: 0.34,
  });
  private clear() {
    this.root.children.forEach((o) => {
      if (o instanceof T.InstancedMesh) o.dispose();
    });
    this.root.clear();
  }
  build({ side, instanced, lod, cull }: LabConfig) {
    this.clear();
    this.root.scale.setScalar(0.95 / side);
    // One batch per tile keeps spatial culling effective when zoomed in.
    const tile = 10;
    for (let i = 0; i < side; i += tile)
      for (let j = 0; j < side; j += tile) {
        const group = new T.LOD();
        group.position.set(i + tile / 2 - side / 2, 0, j + tile / 2 - side / 2);
        for (const geo of lod ? [this.high, this.low] : [this.high]) {
          const block = new T.Group();
          const batch = instanced
            ? new T.InstancedMesh(geo, this.material, tile * tile)
            : null;
          if (batch) {
            batch.frustumCulled = cull;
            block.add(batch);
          }
          for (let k = 0; k < tile * tile; k++) {
            const x = (k % tile) - 4.5,
              z = Math.floor(k / tile) - 4.5;
            if (batch)
              batch.setMatrixAt(k, new T.Matrix4().makeTranslation(x, 0, z));
            else {
              const mesh = new T.Mesh(geo, this.material);
              mesh.frustumCulled = cull;
              mesh.position.set(x, 0, z);
              block.add(mesh);
            }
          }
          group.addLevel(block, geo === this.high ? 0 : 2.85);
        }
        this.root.add(group);
      }
  }
  get geometryBytes() {
    const buffers = new Set<ArrayBufferLike>();
    this.root.traverseVisible((obj) => {
      if (!(obj instanceof T.Mesh)) return;
      const g: T.BufferGeometry = obj.geometry;
      for (const attr of Object.values(g.attributes))
        buffers.add(attr.array.buffer);
      if (g.index) buffers.add(g.index.array.buffer);
      if (obj instanceof T.InstancedMesh)
        buffers.add(obj.instanceMatrix.array.buffer);
    });
    return [...buffers].reduce((total, b) => total + b.byteLength, 0);
  }
  dispose() {
    this.clear();
    this.high.dispose();
    this.low.dispose();
    this.material.dispose();
  }
}
export async function benchmark(
  config: LabConfig,
  lab: Lab,
  renderer: T.WebGLRenderer,
  signal: AbortSignal,
  progress: (value: number) => void,
) {
  const results: Result[] = [];
  const { width, height } = renderer.domElement;
  for (const instanced of [false, true]) {
    const settings = { ...config, instanced };
    lab.build(settings);
    let last = 0;
    const samples: number[] = [];
    for (let i = 0; i < 55; i++) {
      const now = await new Promise<number>((resolve) =>
        requestAnimationFrame(resolve),
      );
      signal.throwIfAborted();
      if (
        renderer.domElement.width !== width ||
        renderer.domElement.height !== height ||
        document.hidden
      )
        throw Error('Viewport changed');
      if (i >= 10) samples.push(now - last);
      last = now;
      progress(Math.round((((instanced ? 55 : 0) + i + 1) / 110) * 100));
    }
    const { calls, triangles } = renderer.info.render;
    results.push({
      ...settings,
      width,
      height,
      calls,
      triangles,
      geometryBytes: lab.geometryBytes,
      ...summarize(samples),
    });
  }
  return results;
}
