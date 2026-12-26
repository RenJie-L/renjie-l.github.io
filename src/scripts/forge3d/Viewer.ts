import * as T from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { MeshBVH, acceleratedRaycast } from 'three-mesh-bvh';
import { section, type Axis, type XYZ } from './geometry';
import { Cap } from './Cap';
import { renderCatalogue, travel } from './catalogue';
import { finishSteel } from './Planet';
import { Lab } from './lab';

export interface Part {
  id: string;
  name: string;
  group: string;
  triangles: number;
  size: XYZ;
  materials: string[];
}
export interface Hit {
  id: string;
  point: XYZ;
  normal: XYZ;
}
type Surface = T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>;
type Entry = {
  object: T.Object3D;
  origin: T.Vector3;
  offset: T.Vector3;
  meshes: Surface[];
};
export type Stats = {
  fps: number;
  calls: number;
  triangles: number;
  pick: number;
};
const V = T.Vector3;
const halfFovTan = Math.tan(T.MathUtils.degToRad(16));
const views = {
  iso: [0.55, 0.32, 1],
  front: [0, 0, 1],
  right: [1, 0, 0],
  top: [0, 1, 0.0001],
  back: [0, 0, -1],
  left: [-1, 0, 0],
  bottom: [0, -1, 0.0001],
};
export type View = keyof typeof views;
export type Settings = {
  hidden: string[];
  selected: string[];
  ghost: string[];
  explode: number;
  cut: boolean;
  axis: Axis;
  flip: boolean;
  position: number;
  fill: boolean;
  boxCut: boolean;
  extents: XYZ;
};

function release(root: T.Object3D) {
  const resources = new Set<{ dispose(): void }>();
  root.traverse((o) => {
    if (!(o instanceof T.Mesh)) return;
    resources.add(o.geometry);
    for (const m of [o.material].flat()) {
      resources.add(m);
      for (const t of Object.values(m))
        if (t instanceof T.Texture) resources.add(t);
    }
  });
  resources.forEach((r) => r.dispose());
}
export class Viewer {
  renderer: T.WebGLRenderer;
  private planet = false;
  private panorama = false;
  private scene = new T.Scene();
  private model = new T.Group();
  private parts = new Map<string, Entry>();
  private camera: T.PerspectiveCamera | T.OrthographicCamera =
    new T.PerspectiveCamera(32, 1, 0.001, 1000);
  controls: OrbitControls;
  private observer: ResizeObserver;
  private env: T.WebGLRenderTarget;
  private ray = new T.Raycaster();
  private contour = new T.LineSegments(
    new T.BufferGeometry(),
    new T.LineBasicMaterial({ color: 0xfec054, depthTest: false }),
  );
  private plane = new T.Plane();
  private cap = new Cap();
  private hover = '';
  private pickTime = 0;
  private settings?: Settings;
  private disposed = false;
  private span = 1;
  private targetSpan = 1;
  private box = new T.Box3();
  private viewSize = 1;
  private move?: {
    start: number;
    from: T.Vector3;
    to: T.Vector3;
    eye: T.Vector3;
    end: T.Vector3;
  };
  private events = new AbortController();
  lab = new Lab();
  onHit?: (hit: Hit | null, multi: boolean, focus: boolean) => void;
  onRender?: () => void;
  onStats?: (s: Stats) => void;
  snap = true;
  bvh = true;
  constructor(
    private host: HTMLElement,
    private frame: HTMLElement,
  ) {
    const renderer = (this.renderer = new T.WebGLRenderer({
      antialias: true,
      alpha: true,
      stencil: true,
    }));
    host.appendChild(renderer.domElement);
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    renderer.toneMapping = T.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    const room = new RoomEnvironment();
    const gen = new T.PMREMGenerator(renderer);
    this.env = gen.fromScene(room, 0.04);
    room.dispose();
    gen.dispose();
    this.scene.environment = this.env.texture;
    this.scene.environmentIntensity = 0.68;
    const key = new T.DirectionalLight(0xfff8ea, 2.3);
    key.position.set(3, 6, 5);
    const rim = new T.DirectionalLight(0xc5dbff, 2.2);
    rim.position.set(-4, 3, -3);
    this.contour.renderOrder = 4;
    this.contour.frustumCulled = false;
    this.lab.root.visible = false;
    this.scene.add(this.cap, key, rim, this.model, this.contour, this.lab.root);
    this.controls = new OrbitControls(this.camera, renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.addEventListener('start', () => (this.move = undefined));
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(host);
    this.observer.observe(frame);
    this.resize();
    this.bind();
    let prev = performance.now(),
      frames = 0;
    renderer.setAnimationLoop((now) => {
      if (this.move) {
        const { start, from, to, eye, end } = this.move;
        const t =
          1 - Math.pow(1 - T.MathUtils.clamp((now - start) / 420, 0, 1), 3);
        this.controls.target.lerpVectors(from, to, t);
        this.camera.position.lerpVectors(eye, end, t);
        if (t === 1) this.move = undefined;
      }
      this.controls.update();
      renderer.render(this.scene, this.camera);
      this.onRender?.();
      frames++;
      if (now - prev > 550) {
        const { calls, triangles } = renderer.info.render;
        this.onStats?.({
          calls,
          triangles,
          pick: this.pickTime,
          fps: Math.round((frames * 1000) / (now - prev)),
        });
        prev = now;
        frames = 0;
      }
    });
  }
  private resize() {
    const w = this.host.clientWidth || 1,
      h = this.host.clientHeight || 1;
    const size = this.renderer.getSize(new T.Vector2());
    if (size.x !== w || size.y !== h) this.renderer.setSize(w, h, false);

    // The frame guides composition only. Project into the entire canvas so
    // panning, raycasting and annotations also work outside the frame.
    const { offsetLeft, offsetTop, clientWidth, clientHeight } = this.frame;
    const scale =
      h /
      Math.max(
        1,
        Math.min(clientHeight * (this.panorama ? 1.57 : 1), clientWidth),
      );
    const c = this.camera;
    if (c instanceof T.PerspectiveCamera) {
      c.fov = T.MathUtils.radToDeg(2 * Math.atan(halfFovTan * scale));
    } else {
      c.top = (this.viewSize * scale) / 2;
      c.bottom = -c.top;
      c.right = (c.top * w) / h;
      c.left = -c.right;
    }
    c.setViewOffset(
      w,
      h,
      (w - clientWidth) / 2 - offsetLeft,
      (h - clientHeight) / 2 - offsetTop,
      w,
      h,
    );
  }
  async load(english: boolean, file?: File, example: 'pe01' | 'r7' = 'pe01') {
    const planet = !file && example === 'pe01';
    const manager = new T.LoadingManager();
    manager.setURLModifier((url) => {
      if (!/^(blob:|data:)/.test(url))
        throw Error('Only embedded assets supported');
      return url;
    });
    const data = file
      ? await file.arrayBuffer()
      : await fetch('/assets/forge3d/' + example + '.glb', {
          signal: this.events.signal,
        }).then((r) => {
          if (!r.ok) throw Error('Model unavailable');
          return r.arrayBuffer();
        });
    MeshoptDecoder.useWorkers(2);
    const { scene } = await new GLTFLoader(manager)
      .setMeshoptDecoder(MeshoptDecoder)
      .parseAsync(data, '')
      .finally(() => MeshoptDecoder.useWorkers(0));
    const bounds = new T.Box3().setFromObject(scene, true);
    const span = Math.max(...bounds.getSize(new V()).toArray());
    if (!span || !Number.isFinite(span) || this.disposed) {
      release(scene);
      throw Error('Empty model');
    }
    const center = bounds.getCenter(new V());
    const entries = new Map<string, Entry>();
    const list: Part[] = [];
    const roots: T.Object3D[] = [];
    if (file) {
      scene.traverse((o) => {
        if (o instanceof T.Mesh) roots.push(o);
      });
      if (
        roots.some(
          (o) =>
            o instanceof T.SkinnedMesh ||
            o instanceof T.InstancedMesh ||
            o.children.length ||
            Array.isArray((o as T.Mesh).material),
        )
      ) {
        release(scene);
        throw Error('Unsupported hierarchy');
      }
    } else roots.push(...scene.children);
    if (!roots.length) {
      release(scene);
      throw Error('No mesh');
    }
    try {
      roots.forEach((object, index) => {
        const id = file ? 'M' + (index + 1) : object.name;
        const meshes: Surface[] = [];
        const materials = new Set<string>();
        let triangles = 0;
        object.traverse((child) => {
          if (!(child instanceof T.Mesh)) return;
          const mesh = child as Surface;
          const g = mesh.geometry;
          g.boundsTree ??= new MeshBVH(g);
          mesh.raycast = acceleratedRaycast;
          mesh.userData.part = id;
          triangles += (g.index?.count ?? g.getAttribute('position').count) / 3;
          const original = mesh.material;
          materials.add(original.name || 'GLB');
          mesh.material =
            original instanceof T.MeshStandardMaterial
              ? original.clone()
              : new T.MeshStandardMaterial({ color: 0xb7c1c8 });
          mesh.material.side = T.DoubleSide;
          if (planet) finishSteel(mesh.material);
          mesh.userData.base = {
            opacity: mesh.material.opacity,
            transparent: mesh.material.transparent,
            depthWrite: mesh.material.depthWrite,
            emissive: mesh.material.emissive.clone(),
          };
          meshes.push(mesh);
        });
        const box = new T.Box3().setFromObject(object, true);
        const offset = file
          ? box.getCenter(new V()).sub(center).multiplyScalar(0.7)
          : new V().fromArray(object.userData.offset);
        entries.set(id, {
          object,
          origin: object.position.clone(),
          offset,
          meshes,
        });
        list.push({
          id,
          name: file
            ? object.name || id
            : object.userData[english ? 'en' : 'cn'],
          group: file ? 'M' : id[0],
          triangles,
          size: box.getSize(new V()).multiplyScalar(1000).toArray(),
          materials: [...materials],
        });
      });
    } catch (error) {
      release(scene);
      throw error;
    }
    release(this.model);
    this.model.clear();
    this.planet = planet;
    this.hover = '';
    this.parts = entries;
    this.span = this.targetSpan = span;
    this.model.position.copy(center).negate();
    this.model.add(scene);
    this.model.updateMatrixWorld(true);
    this.box.copy(bounds).translate(this.model.position);
    this.controls.minDistance = span * 0.03;
    this.controls.maxDistance = span * 10;
    this.showLab(false);
    return list;
  }
  catalogue() {
    return renderCatalogue(this.renderer, this.scene, this.model, this.planet);
  }
  // Callouts use the source assembly coordinates, before GLB quantization.
  projectAnchor(id: string, point: readonly number[]) {
    const part = this.parts.get(id);
    if (!part?.object.visible) return null;
    return this.screen(
      new V()
        .fromArray(point)
        .add(this.model.position)
        .addScaledVector(part.offset, travel(id, this.settings?.explode ?? 0)),
    );
  }
  showLab(active: boolean) {
    this.lab.root.visible = active;
    this.cap.visible = false;
    this.model.visible = !active;
    this.scene.environmentIntensity = this.planet && !active ? 0.55 : 0.68;
    this.contour.visible = !active && !!this.settings?.cut;
    this.controls.minDistance = active ? 0.08 : this.span * 0.03;
    this.controls.maxDistance = active ? 8 : this.span * 10;
    this.fit('iso', undefined, false);
  }
  fit(view: View = 'iso', id?: string, animate = true) {
    const c = this.camera;
    const lab = this.lab.root.visible;
    const center = new V();
    let size = lab ? 1.45 : this.targetSpan;
    const item = id ? this.parts.get(id) : null;
    if (item && !lab) {
      const box = new T.Box3().setFromObject(item.object, true);
      box.getCenter(center);
      size = box.getSize(new V()).length();
    }
    let narrow = false;
    if (
      !item &&
      !lab &&
      this.planet &&
      this.settings?.hidden.length &&
      this.settings.explode === 0
    ) {
      const bounds = new T.Box3();
      for (const m of this.visible()) bounds.expandByObject(m, true);
      const dims = bounds.getSize(new V());
      if (!bounds.isEmpty()) {
        bounds.getCenter(center);
        size = Math.max(dims.x, dims.y, dims.z);
        narrow = dims.y > size * 0.55;
      }
    }
    this.panorama =
      !narrow &&
      this.planet &&
      !lab &&
      !item &&
      !['top', 'bottom'].includes(view);
    if (this.panorama && view === 'iso')
      center.y +=
        this.span *
        (-0.045 + 0.105 * Math.max(0, this.targetSpan / this.span - 1));
    const dir = new V(
      ...(lab && view === 'iso'
        ? [0.72, 0.92, 1]
        : this.planet && view === 'iso'
          ? [
              0.395,
              narrow
                ? 0.58
                : this.frame.clientWidth < this.frame.clientHeight
                  ? 0.64
                  : 0.34,
              1,
            ]
          : views[view]),
    ).normalize();
    this.viewSize =
      size * (lab ? 1.14 : this.panorama ? 1.12 : narrow ? 1.37 : 1.17);
    c.near = size / 1000;
    c.far = Math.max(this.span, 1) * 40;
    c.zoom = 1;
    this.resize();
    const end = center
      .clone()
      .addScaledVector(dir, this.viewSize / (2 * halfFovTan));
    this.move = undefined;
    if (
      animate &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches &&
      dir.dot(c.position.clone().sub(this.controls.target).normalize()) > -0.92
    ) {
      this.move = {
        start: performance.now(),
        from: this.controls.target.clone(),
        to: center,
        eye: c.position.clone(),
        end,
      };
    } else {
      c.position.copy(end);
      this.controls.target.copy(center);
      this.controls.update();
    }
  }
  projection(ortho: boolean) {
    const old = this.camera;
    if (ortho === old instanceof T.OrthographicCamera) return;
    const delta = old.position.clone().sub(this.controls.target);
    this.viewSize = ortho
      ? 2 * delta.length() * halfFovTan
      : this.viewSize / old.zoom;
    this.camera = ortho
      ? new T.OrthographicCamera()
      : new T.PerspectiveCamera(32);
    this.camera.position
      .copy(this.controls.target)
      .add(delta.setLength(this.viewSize / (2 * halfFovTan)));
    this.camera.near = old.near;
    this.camera.far = old.far;
    this.controls.object = this.camera;
    this.resize();
    this.controls.update();
  }
  private colorize() {
    if (!this.settings) return;
    const { selected, ghost } = this.settings;
    for (const [id, item] of this.parts) {
      for (const mesh of item.meshes) {
        const mat = mesh.material,
          base = mesh.userData.base;
        mat.emissive.copy(base.emissive);
        if (selected.includes(id)) mat.emissive.setHex(0x0178b4);
        else if (this.hover === id) mat.emissive.setHex(0x124467);
        mat.opacity = ghost.includes(id) ? 0.23 : base.opacity;
        mat.transparent = ghost.includes(id) || base.transparent;
        mat.depthWrite = !ghost.includes(id) && base.depthWrite;
      }
    }
  }
  update(settings: Settings) {
    const { hidden, explode, cut, axis, flip, position } = settings;
    this.settings = settings;
    this.colorize();
    this.targetSpan = this.span * (1 + 0.55 * explode);
    for (const [id, { object, origin, offset }] of this.parts) {
      object.visible = !hidden.includes(id);
      const local = object.parent!.matrixWorld.clone().invert();
      const displacement = offset
        .clone()
        .applyMatrix4(local)
        .sub(new V().applyMatrix4(local));
      object.position
        .copy(origin)
        .addScaledVector(displacement, travel(id, explode));
    }
    this.model.updateMatrixWorld(true);
    const sign = flip ? 1 : -1;
    const distance = T.MathUtils.lerp(
      this.box.min[axis],
      this.box.max[axis],
      position,
    );
    this.plane.normal.setScalar(0)[axis] = sign;
    this.plane.constant = -distance * sign;
    this.cap.visible = false;
    const enabled = cut && !this.lab.root.visible;
    this.renderer.clippingPlanes = enabled ? [this.plane] : [];
    if (enabled && settings.boxCut) {
      const size = this.box.getSize(new V());
      this.renderer.clippingPlanes = settings.extents.flatMap((factor, i) => {
        const d = (size.getComponent(i) * factor) / 2;
        return [1, -1].map(
          (direction) => new T.Plane(new V().setComponent(i, direction), d),
        );
      });
    }
    this.contour.visible = enabled && !settings.boxCut;
    if (!this.contour.visible) return '';
    const { points, path } = section(this.visible(), this.plane, axis);
    if (settings.fill) this.cap.draw(points, this.plane, this.span);
    this.contour.geometry.dispose();
    this.contour.geometry = new T.BufferGeometry().setAttribute(
      'position',
      new T.Float32BufferAttribute(points, 3),
    );
    return path;
  }
  private visible() {
    return [...this.parts.values()].flatMap((p) =>
      p.object.visible ? p.meshes : [],
    );
  }
  project(point: XYZ, id: string) {
    const part = this.parts.get(id);
    if (!part?.object.visible) return null;
    const p = new V().fromArray(point).applyMatrix4(part.object.matrixWorld);
    if (
      this.renderer.clippingPlanes.some(
        (plane) => plane.distanceToPoint(p) < -1e-6,
      )
    )
      return null;
    return this.screen(p);
  }
  projectWorld(p: T.Vector3) {
    return this.screen(p);
  }
  frameExplosion(amount: number) {
    this.targetSpan = this.span * (1 + 0.55 * amount);
    this.fit();
  }
  private screen(p: T.Vector3) {
    p.project(this.camera);
    return p.z < -1 || p.z > 1
      ? null
      : [
          (p.x + 1) * 0.5 * this.host.clientWidth,
          (1 - p.y) * 0.5 * this.host.clientHeight,
        ];
  }
  axisVector(axis: Axis) {
    const v = new V();
    v[axis] = 1;
    return v.applyQuaternion(this.camera.quaternion.clone().invert()).toArray();
  }
  toWorld(hit: Hit) {
    return new V()
      .fromArray(hit.point)
      .applyMatrix4(this.parts.get(hit.id)!.object.matrixWorld);
  }
  private pick(e: PointerEvent, snap: boolean) {
    const start = performance.now();
    const { left, top, width, height } =
      this.renderer.domElement.getBoundingClientRect();
    const x = e.clientX - left,
      y = e.clientY - top;
    this.ray.setFromCamera(
      new T.Vector2((x / width) * 2 - 1, 1 - (y / height) * 2),
      this.camera,
    );
    this.ray.firstHitOnly = !this.settings?.cut;
    const meshes = this.visible();
    for (const m of meshes)
      m.raycast = this.bvh ? acceleratedRaycast : T.Mesh.prototype.raycast;
    const result = this.ray
      .intersectObjects(meshes, false)
      .find((h) =>
        this.renderer.clippingPlanes.every(
          (plane) => plane.distanceToPoint(h.point) >= -1e-7,
        ),
      );
    this.pickTime = performance.now() - start;
    if (!result?.face) return null;
    const { point, object, face } = result;
    const mesh = object as Surface;
    const id = mesh.userData.part;
    if (this.snap && snap) {
      const vertices = [face.a, face.b, face.c].map((i) =>
        new V()
          .fromBufferAttribute(mesh.geometry.attributes.position, i)
          .applyMatrix4(mesh.matrixWorld),
      );
      let best = 10;
      for (let i = 0; i < 3; i++) {
        const a = vertices[i],
          b = vertices[(i + 1) % 3];
        for (const p of [
          a,
          a.clone().lerp(b, 0.5),
          new T.Line3(a, b).closestPointToPoint(point, true, new V()),
        ]) {
          if (
            this.renderer.clippingPlanes.some(
              (plane) => plane.distanceToPoint(p) < 0,
            )
          )
            continue;
          const s = this.screen(p.clone());
          if (!s) continue;
          const d = Math.hypot(s[0] - x, s[1] - y);
          if (d < best) {
            best = d;
            point.copy(p);
          }
        }
      }
    }
    const local = this.parts.get(id)!.object.worldToLocal(point);
    return {
      id,
      point: local.toArray(),
      normal: face.normal
        .clone()
        .applyNormalMatrix(new T.Matrix3().getNormalMatrix(mesh.matrixWorld))
        .toArray(),
    } as Hit;
  }
  private bind() {
    const canvas = this.renderer.domElement;
    const opts = { signal: this.events.signal };
    let down: PointerEvent | undefined,
      prev = 0,
      lastTap = 0;
    canvas.addEventListener(
      'pointerdown',
      (e) => {
        down = e.isPrimary ? e : undefined;
      },
      opts,
    );
    canvas.addEventListener(
      'pointerup',
      (e) => {
        if (
          !down ||
          this.lab.root.visible ||
          e.button !== 0 ||
          down.pointerId !== e.pointerId ||
          Math.hypot(e.clientX - down.clientX, e.clientY - down.clientY) > 5
        )
          return;
        const hit = this.pick(e, true);
        this.onHit?.(
          hit,
          e.shiftKey || e.ctrlKey || e.metaKey,
          e.timeStamp - lastTap < 320,
        );
        lastTap = e.timeStamp;
      },
      opts,
    );
    canvas.addEventListener(
      'pointermove',
      (e) => {
        if (
          e.buttons ||
          this.lab.root.visible ||
          e.pointerType === 'touch' ||
          e.timeStamp - prev < 55
        )
          return;
        prev = e.timeStamp;
        const id = this.pick(e, false)?.id ?? '';
        if (id !== this.hover) {
          this.hover = id;
          this.colorize();
        }
      },
      opts,
    );
    canvas.addEventListener(
      'pointerleave',
      () => {
        this.hover = '';
        this.colorize();
      },
      opts,
    );
  }
  bookmark() {
    return {
      eye: this.camera.position.toArray(),
      target: this.controls.target.toArray(),
      zoom: this.camera.zoom,
      viewSize: this.viewSize,
      panorama: this.panorama,
    };
  }
  restore(b: ReturnType<Viewer['bookmark']>) {
    this.move = undefined;
    this.camera.position.fromArray(b.eye);
    this.controls.target.fromArray(b.target);
    this.camera.zoom = b.zoom;
    this.viewSize = b.viewSize;
    this.panorama = b.panorama;
    this.resize();
    this.controls.update();
  }
  dispose() {
    this.disposed = true;
    this.events.abort();
    this.renderer.setAnimationLoop(null);
    this.observer.disconnect();
    this.cap.dispose();
    this.controls.dispose();
    this.env.dispose();
    this.lab.dispose();
    release(this.model);
    this.contour.geometry.dispose();
    this.contour.material.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
