import * as T from 'three';

export const plates = [
  { group: '', parts: [], direction: [0.62, 0.25, 1] },
  {
    group: 'A',
    parts: ['A01', 'A02', 'A03', 'A04'],
    direction: [1.1, 0.37, 1],
  },
  { group: 'B', parts: ['B01'], direction: [0.65, 0.61, 1] },
  { group: 'C', parts: ['C01'], direction: [1.4, 0.76, 1] },
  { group: 'D', parts: ['D01'], direction: [-0.35, 0.22, 1] },
  { group: 'E', parts: ['E01'], direction: [0.69, 0.44, 1] },
] as const;

export const planetPlates = [
  { group: '', parts: [], direction: [0.48, 0.42, 1] },
  { group: 'A', parts: ['A01', 'A02', 'A05'], direction: [0.72, 0.53, 1] },
  {
    group: 'B',
    parts: [
      'B01',
      'B02',
      'B04',
      'B07',
      'B09',
      ...['B03', 'B06', 'B08', 'B10'].flatMap((code) =>
        Array.from(
          { length: code === 'B08' ? 7 : 28 },
          (_, i) => code + '-' + String(i + 1).padStart(2, '0'),
        ),
      ),
    ],
    direction: [0.48, 0.62, 1],
  },
  {
    group: 'C',
    parts: ['C01-01', 'C02-01', 'C03-01'],
    direction: [1, 0.42, 1],
  },
  {
    group: 'D',
    parts: [
      'D01',
      'D02',
      'D03',
      'D04',
      'D05',
      'D06',
      'D07',
      'D08',
      'D09',
      'D11',
    ].map((c) => c + '-01'),
    direction: [-1, 0.68, 1],
  },
  {
    group: 'E',
    parts: ['E01-01', 'E02-01', 'E03-01'],
    direction: [0.7, 0.51, 1],
  },
] as const;

export const planetPins = [
  { id: 'B03-01', anchor: [0, 1008, 407], dx: -0.17, dy: -0.11 },
  { id: 'C01-02', anchor: [457, 667, 365], dx: 0.18, dy: -0.12 },
  { id: 'D02-01', anchor: [-117, 336, 1300], dx: -0.14, dy: 0.08 },
] as const;

// Render the catalogue once, using the same decoded geometry and materials.
// Orthographic cells share one canvas and never add a second WebGL context.
export function renderCatalogue(
  renderer: T.WebGLRenderer,
  studio: T.Scene,
  model: T.Group,
  planet = false,
) {
  const catalogue = planet ? planetPlates : plates;
  const { width, height } = renderer.getSize(new T.Vector2());
  const ratio = renderer.getPixelRatio();
  const planes = renderer.clippingPlanes;
  const lights = new T.Scene();
  lights.environment = studio.environment;
  lights.environmentIntensity = studio.environmentIntensity;
  for (const child of studio.children) {
    if (child instanceof T.DirectionalLight) {
      const lamp = child.clone();
      lamp.castShadow = false;
      lights.add(lamp);
    }
  }
  const scene = model.children[0];
  const cell = 1.5;
  const halfWidth = (catalogue.length * cell) / 2;
  const camera = new T.OrthographicCamera(
    -halfWidth,
    halfWidth,
    0.5,
    -0.5,
    0.1,
    20,
  );
  camera.position.z = 8;
  for (const [index, plate] of catalogue.entries()) {
    const root = new T.Group();
    const ids: readonly string[] = plate.parts;
    for (const part of scene.children) {
      if (!ids.length || ids.includes(part.name)) root.add(part.clone());
    }
    camera.lookAt(0, 0, 0);
    const orientation = new T.Matrix4().lookAt(
      new T.Vector3(...plate.direction),
      new T.Vector3(),
      camera.up,
    );
    root.quaternion.setFromRotationMatrix(orientation).invert();
    if (!planet && index >= 2)
      root.rotateOnWorldAxis(
        new T.Vector3(0, 0, 1),
        [0, 0, -0.28, 0.63, -0.22, -0.82][index],
      );
    const bounds = new T.Box3().setFromObject(root, true);
    const size = bounds.getSize(new T.Vector3());
    const factor = Math.min(1.32 / size.x, 0.92 / size.y);
    root.scale.setScalar(factor);
    root.position
      .copy(bounds.getCenter(new T.Vector3()))
      .multiplyScalar(-factor);
    root.position.x += cell * (index + 0.5) - halfWidth;
    lights.add(root);
  }
  try {
    renderer.clippingPlanes = [];
    renderer.setDrawingBufferSize(336 * catalogue.length, 224, 1);
    renderer.render(lights, camera);
    return renderer.domElement.toDataURL('image/png');
  } finally {
    renderer.setDrawingBufferSize(width, height, ratio);
    renderer.clippingPlanes = planes;
  }
}

// Numbered pins on the R7 head, front cover and a barrel. Offsets are in the
// original assembly coordinate system (metres), before node quantization.
export const pins = [
  { id: 'C01', anchor: [-0.045, 0.415, 0.069], dx: -0.19, dy: -0.045 },
  { id: 'A03', anchor: [-0.125, 0.055, 0.118], dx: -0.23, dy: -0.095 },
  { id: 'B03', anchor: [0.286, -0.064, 0.078], dx: 0.19, dy: -0.09 },
] as const;

// The drive flange and front cover open first, while the radial groups
// spread more gradually. All offsets still reach their authored end positions.
export function travel(id: string, t: number) {
  if (id === 'A04') return t * (1.8 - 0.8 * t);
  if (id === 'A03') return t * (1.35 - 0.35 * t);
  if (id.startsWith('E')) return t * t;
  return t;
}
