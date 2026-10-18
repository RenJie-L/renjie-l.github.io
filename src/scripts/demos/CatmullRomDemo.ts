import { CatmullRomCurve3 } from 'three/src/extras/curves/CatmullRomCurve3.js';
import { Vector3 } from 'three/src/math/Vector3.js';

const INITIAL_POINTS = [
  [82, 250],
  [210, 100],
  [275, 95],
  [435, 265],
  [520, 250],
  [638, 110],
] as const;
const DURATION_MS = 10000;
const SVG_NS = 'http://www.w3.org/2000/svg';

export class CatmullRomDemoController {
  private readonly events = new AbortController();
  private readonly svg: SVGSVGElement;
  private readonly handles: SVGGElement[];
  private readonly curve: CatmullRomCurve3;
  private readonly path: SVGPathElement;
  private readonly halo: SVGPathElement;
  private readonly polygon: SVGPolylineElement;
  private readonly camera: SVGGElement;
  private readonly samples: SVGCircleElement[];
  private readonly type: HTMLSelectElement;
  private readonly sampling: HTMLSelectElement;
  private readonly progress: HTMLInputElement;
  private readonly progressValue: HTMLOutputElement;
  private readonly playButton: HTMLButtonElement;
  private readonly tension: HTMLInputElement;
  private readonly point = new Vector3();
  private readonly tangent = new Vector3();
  private position = 0;
  private playing = false;
  private visible = false;
  private frame: number | undefined;
  private previousTime: number | undefined;
  private drag: { index: number; pointerId: number } | undefined;

  constructor(private readonly root: HTMLElement) {
    const get = <T extends Element>(selector: string) =>
      root.querySelector<T>(selector)!;
    this.svg = get<SVGSVGElement>('[data-editor]');
    this.handles = [...root.querySelectorAll<SVGGElement>('[data-point]')];
    this.path = get<SVGPathElement>('[data-curve-path]');
    this.halo = get<SVGPathElement>('[data-curve-halo]');
    this.polygon = get<SVGPolylineElement>('[data-polygon]');
    this.camera = get<SVGGElement>('[data-camera]');
    this.type = get<HTMLSelectElement>('[data-curve-type]');
    this.sampling = get<HTMLSelectElement>('[data-sampling]');
    this.progress = get<HTMLInputElement>('[data-progress]');
    this.progressValue = get<HTMLOutputElement>('[data-progress-value]');
    this.playButton = get<HTMLButtonElement>('[data-play]');
    this.tension = get<HTMLInputElement>('[data-tension]');
    this.curve = new CatmullRomCurve3(
      INITIAL_POINTS.map(([x, z]) => new Vector3(x, 0, z)),
      false,
      'centripetal',
      0.5,
    );
    this.curve.arcLengthDivisions = 600;
    const sampleGroup = get<SVGGElement>('[data-samples]');
    // Replace rather than append so reconnecting through Astro navigation is safe.
    sampleGroup.replaceChildren();
    this.samples = Array.from({ length: 31 }, () => {
      const circle = document.createElementNS(SVG_NS, 'circle');
      circle.setAttribute('r', '3');
      sampleGroup.append(circle);
      return circle;
    });

    const { signal } = this.events;
    this.svg.addEventListener('pointerdown', this.onPointerDown, { signal });
    this.svg.addEventListener('pointermove', this.onPointerMove, { signal });
    this.svg.addEventListener('pointerup', this.onPointerEnd, { signal });
    this.svg.addEventListener('pointercancel', this.onPointerEnd, { signal });
    this.svg.addEventListener('lostpointercapture', this.onPointerEnd, {
      signal,
    });
    this.svg.addEventListener('keydown', this.onKeyDown, { signal });
    this.type.addEventListener(
      'change',
      () => {
        const value = this.type.value;
        if (
          value !== 'centripetal' &&
          value !== 'chordal' &&
          value !== 'catmullrom'
        )
          return;
        this.curve.curveType = value;
        this.rebuild();
      },
      { signal },
    );
    this.sampling.addEventListener('change', () => this.rebuild(), { signal });
    this.tension.addEventListener(
      'input',
      () => {
        this.curve.tension = Number(this.tension.value);
        this.rebuild();
      },
      { signal },
    );
    this.progress.addEventListener(
      'input',
      () => {
        this.setPlaying(false);
        this.position = Number(this.progress.value) / 1000;
        this.renderCamera();
      },
      { signal },
    );
    this.playButton.addEventListener(
      'click',
      () => {
        if (this.position >= 1) this.position = 0;
        this.setPlaying(!this.playing);
        this.renderCamera();
      },
      { signal },
    );
    get<HTMLButtonElement>('[data-reset]').addEventListener(
      'click',
      this.reset,
      { signal },
    );
    document.addEventListener('visibilitychange', this.syncAnimation, {
      signal,
    });
    window.addEventListener('blur', () => this.finishDrag(), { signal });

    this.reset();
    this.camera.removeAttribute('visibility');
    get<HTMLFieldSetElement>('[data-controls]').disabled = false;
    this.root.dataset.ready = 'true';
  }

  setVisible(visible: boolean) {
    this.visible = visible;
    this.syncAnimation();
  }

  dispose() {
    this.setPlaying(false);
    this.finishDrag();
    this.events.abort();
    this.root.querySelector<HTMLFieldSetElement>('[data-controls]')!.disabled =
      true;
    delete this.root.dataset.ready;
  }

  private reset = () => {
    this.setPlaying(false);
    this.finishDrag();
    this.position = 0;
    this.curve.points.forEach((point, index) => {
      point.set(INITIAL_POINTS[index][0], 0, INITIAL_POINTS[index][1]);
    });
    this.type.value = this.curve.curveType = 'centripetal';
    this.sampling.value = 'arc';
    this.curve.tension = 0.5;
    this.tension.value = '0.5';
    this.rebuild();
  };

  private rebuild() {
    // Dragging and changing curve type both invalidate the arc-length lookup.
    this.curve.updateArcLengths();
    const coordinates = this.curve.getPoints(300);
    const path = coordinates
      .map(
        (point, index) =>
          `${index === 0 ? 'M' : 'L'}${point.x.toFixed(2)},${point.z.toFixed(2)}`,
      )
      .join(' ');
    this.path.setAttribute('d', path);
    this.halo.setAttribute('d', path);
    this.polygon.setAttribute(
      'points',
      this.curve.points.map((point) => `${point.x},${point.z}`).join(' '),
    );
    this.handles.forEach((handle, index) => {
      const point = this.curve.points[index];
      handle.setAttribute('transform', `translate(${point.x} ${point.z})`);
      handle.setAttribute(
        'aria-label',
        `控制点 P${index}，X ${Math.round(point.x)}，Z ${Math.round(point.z)}；用方向键移动，Shift 加速`,
      );
    });
    this.samples.forEach((sample, index) => {
      const point = this.sample(index / (this.samples.length - 1));
      sample.setAttribute('cx', String(point.x));
      sample.setAttribute('cy', String(point.z));
    });
    const uniform = this.curve.curveType === 'catmullrom';
    this.root.querySelector<HTMLElement>('[data-tension-control]')!.hidden =
      !uniform;
    this.tension.disabled = !uniform;
    this.root.querySelector<HTMLOutputElement>('[data-tension-value]')!.value =
      this.curve.tension.toFixed(2);
    const descriptions = {
      centripetal: '向心参数化适合从不等距控制点开始',
      catmullrom:
        '均匀参数化忽略点间距离，拉近节点可观察到更明显的过冲；张力只影响此模式',
      chordal: '弦长参数化按点间距离分配参数间隔，可观察长短线段之间的形状变化',
    };
    const sampling =
      this.sampling.value === 'arc'
        ? '按弧长采样让相机近似匀速前进，蓝色采样点也更均匀。'
        : '按参数采样时，等时间的移动距离可能不同，蓝色采样点的疏密显示了速度差异。';
    this.root.querySelector<HTMLElement>('[data-explanation]')!.textContent =
      `${descriptions[this.curve.curveType]}；${sampling}`;
    this.renderCamera();
  }

  private sample(progress: number, target = this.point) {
    return this.sampling.value === 'arc'
      ? this.curve.getPointAt(progress, target)
      : this.curve.getPoint(progress, target);
  }

  private renderCamera() {
    const point = this.sample(this.position);
    const tangent =
      this.sampling.value === 'arc'
        ? this.curve.getTangentAt(this.position, this.tangent)
        : this.curve.getTangent(this.position, this.tangent);
    const angle = (Math.atan2(tangent.z, tangent.x) * 180) / Math.PI;
    this.camera.setAttribute(
      'transform',
      `translate(${point.x} ${point.z}) rotate(${angle})`,
    );
    this.progress.value = String(Math.round(this.position * 1000));
    const percent = `${(this.position * 100).toFixed(1)}%`;
    this.progressValue.value = percent;
    this.progress.setAttribute('aria-valuetext', percent);
  }

  private setPlaying(playing: boolean) {
    this.playing = playing;
    this.playButton.setAttribute('aria-pressed', String(playing));
    this.root.querySelector<HTMLElement>('[data-play-label]')!.textContent =
      playing ? '暂停' : '播放';
    this.root.querySelector<HTMLElement>('[data-play-icon]')!.hidden = playing;
    this.root.querySelector<HTMLElement>('[data-pause-icon]')!.hidden =
      !playing;
    this.syncAnimation();
  }

  private syncAnimation = () => {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
    this.previousTime = undefined;
    if (this.playing && this.visible && !document.hidden) {
      this.frame = requestAnimationFrame(this.animate);
    }
  };

  private animate = (time: number) => {
    this.frame = undefined;
    if (!this.playing || !this.visible || document.hidden) return;
    if (this.previousTime !== undefined) {
      this.position = Math.min(
        1,
        this.position + (time - this.previousTime) / DURATION_MS,
      );
    }
    this.previousTime = time;
    this.renderCamera();
    if (this.position >= 1) {
      this.setPlaying(false);
    } else {
      this.frame = requestAnimationFrame(this.animate);
    }
  };

  private onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || this.drag || !(event.target instanceof Element))
      return;
    const handle = event.target.closest<SVGGElement>('[data-point]');
    if (!handle) return;
    event.preventDefault();
    this.setPlaying(false);
    this.drag = {
      index: Number(handle.dataset.point),
      pointerId: event.pointerId,
    };
    handle.dataset.dragging = 'true';
    handle.focus({ preventScroll: true });
    this.svg.setPointerCapture(event.pointerId);
  };

  private onPointerMove = (event: PointerEvent) => {
    if (!this.drag || event.pointerId !== this.drag.pointerId) return;
    const matrix = this.svg.getScreenCTM();
    if (!matrix) return;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(
      matrix.inverse(),
    );
    this.movePoint(this.drag.index, point.x, point.y);
  };

  private onPointerEnd = (event: PointerEvent) => {
    if (event.pointerId === this.drag?.pointerId) this.finishDrag();
  };

  private finishDrag() {
    if (!this.drag) return;
    const { index, pointerId } = this.drag;
    this.drag = undefined;
    delete this.handles[index].dataset.dragging;
    if (this.svg.hasPointerCapture(pointerId))
      this.svg.releasePointerCapture(pointerId);
  }

  private onKeyDown = (event: KeyboardEvent) => {
    if (!(event.target instanceof Element)) return;
    const handle = event.target.closest<SVGGElement>('[data-point]');
    if (!handle) return;
    const directions: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1],
    };
    const direction = directions[event.key];
    if (!direction) return;
    event.preventDefault();
    this.setPlaying(false);
    const index = Number(handle.dataset.point);
    const point = this.curve.points[index];
    const step = event.shiftKey ? 16 : 4;
    this.movePoint(
      index,
      point.x + direction[0] * step,
      point.z + direction[1] * step,
    );
  };

  private movePoint(index: number, x: number, z: number) {
    this.curve.points[index].set(
      Math.max(40, Math.min(680, x)),
      0,
      Math.max(48, Math.min(312, z)),
    );
    this.rebuild();
  }
}
