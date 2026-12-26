import { Plane, Vector3, Box3, Matrix4, type Mesh, type Triangle } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
export type Mode = 'select' | 'distance' | 'angle' | 'area' | 'height' | 'note';
export type XYZ = [number, number, number];
export const axes = ['x', 'y', 'z'] as const;
export type Axis = (typeof axes)[number];
export function measure(mode: Mode, p: Vector3[], normal?: Vector3) {
  const [a, b, c] = p;
  switch (mode) {
    case 'distance':
      return a.distanceTo(b) * 1000;
    case 'angle':
      return b.distanceToSquared(a) && b.distanceToSquared(c)
        ? (a.clone().sub(b).angleTo(c.clone().sub(b)) * 180) / Math.PI
        : NaN;
    case 'height':
      return Math.abs(b.clone().sub(a).dot(normal!)) * 1000;
    case 'area': {
      const sum = new Vector3();
      for (let i = 0; i < p.length; i++)
        sum.add(new Vector3().crossVectors(p[i], p[(i + 1) % p.length]));
      return sum.length() * 500000;
    }
    default:
      return 0;
  }
}
export function formatMeasure(mode: Mode, n: number, metres = false) {
  if (metres && mode !== 'angle')
    return mode === 'area'
      ? (n / 1e6).toFixed(2) + ' m²'
      : (n / 1000).toFixed(2) + ' m';
  return (
    n.toFixed(2) + (mode === 'angle' ? '°' : mode === 'area' ? ' mm²' : ' mm')
  );
}
// Strictly classify vertices on the plane on one side to avoid duplicate endpoints.
export function cutTriangle(
  tri: Triangle,
  plane: Plane,
  emit: (v: Vector3) => void,
) {
  const { a, b, c } = tri;
  const da = plane.distanceToPoint(a),
    db = plane.distanceToPoint(b),
    dc = plane.distanceToPoint(c);
  const edges = [a, b, c],
    dist = [da, db, dc];
  for (const negative of [true, false])
    for (let i = 0; i < 3; i++) {
      const j = (i + 1) % 3;
      if (dist[i] < 0 === negative && dist[j] < 0 !== negative)
        emit(edges[i].clone().lerp(edges[j], dist[i] / (dist[i] - dist[j])));
    }
}
export function section(meshes: Mesh[], plane: Plane, axis: Axis) {
  const points: number[] = [];
  const bounds = new Box3();
  const [u, v] = axes.filter((a) => a !== axis);
  for (const mesh of meshes) {
    const bvh = mesh.geometry.boundsTree as MeshBVH;
    const local = plane
      .clone()
      .applyMatrix4(new Matrix4().copy(mesh.matrixWorld).invert());
    function emit(vertex: Vector3) {
      vertex.applyMatrix4(mesh.matrixWorld);
      bounds.expandByPoint(vertex);
      points.push(vertex.x, vertex.y, vertex.z);
    }
    bvh.shapecast({
      intersectsBounds: (box) => box.intersectsPlane(local),
      intersectsTriangle: (tri) => {
        cutTriangle(tri, local, emit);
      },
    });
  }
  const center = bounds.getCenter(new Vector3()),
    size = bounds.getSize(new Vector3());
  const scale = 140 / Math.max(size[u], size[v], 1e-6);
  let path = '';
  for (let i = 0; i < points.length; i += 3) {
    const p = new Vector3()
      .fromArray(points, i)
      .sub(center)
      .multiplyScalar(scale);
    path +=
      (i % 6 ? 'L' : 'M') +
      (110 + p[u]).toFixed(2) +
      ' ' +
      (75 - p[v]).toFixed(2);
  }
  return { points, path };
}
export function summarize(samples: number[]) {
  const sorted = [...samples].sort((a, b) => a - b);
  const mean = samples.reduce((a, b) => a + b, 0) / samples.length;
  return {
    fps: Math.round(10000 / mean) / 10,
    p95: Math.round(sorted[Math.ceil(sorted.length * 0.95) - 1] * 10) / 10,
  };
}
