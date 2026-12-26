<script setup lang="ts">
import {
  computed,
  onMounted,
  onBeforeUnmount,
  ref,
  watch,
  shallowRef,
  nextTick,
} from 'vue';
import { createPinia } from 'pinia';
import { Vector3 } from 'three';
import {
  ArrowLeft,
  Box,
  Boxes,
  ChevronDown,
  ChevronRight,
  Eye,
  EyeOff,
  Scan,
  Activity,
  FolderOpen,
  MousePointer2,
  Slice,
  Ruler,
  MessageSquarePlus,
  Layers,
  Focus,
  RotateCcw,
  Maximize,
  Minimize,
  Search,
  Tags,
  Trash2,
  X,
  Play,
  Bookmark,
  FlipHorizontal2,
  Mouse,
  Expand,
  Check,
  SlidersHorizontal,
  Axis3D,
  Blend,
} from '@lucide/vue';
import {
  Viewer,
  type Part,
  type Stats,
  type Hit,
  type View,
} from '../../scripts/forge3d/Viewer';
import {
  axes,
  measure,
  formatMeasure,
  type Mode,
} from '../../scripts/forge3d/geometry';
import {
  useWorkspace,
  toggle,
  type Mark,
} from '../../scripts/forge3d/workspace';
import {
  plates as radialPlates,
  pins as radialPins,
  planetPlates,
  planetPins,
} from '../../scripts/forge3d/catalogue';
import GlassPanel from './GlassPanel.vue';
import LabPanel from './LabPanel.vue';
import './forge.css';

const props = defineProps<{ english?: boolean }>();
const t = (cn: string, en: string) => (props.english ? en : cn);
const w = useWorkspace(createPinia());
const s = computed(() => w.settings);
const host = ref<HTMLElement>();
const frame = ref<HTMLElement>();
const input = ref<HTMLInputElement>();
const viewer = shallowRef<Viewer>();
const parts = shallowRef<Part[]>([]);
const loading = ref(true),
  failed = ref(false),
  busy = ref(false),
  full = ref(false);
const filename = ref(''),
  query = ref(''),
  panel = ref(''),
  path = ref(''),
  message = ref('');
const collapsed = ref<string[]>(['C', 'D', 'E']);
const stats = ref<Stats>({ calls: 0, triangles: 0, fps: 0, pick: 0 });
const bookmark = ref<ReturnType<Viewer['bookmark']>>();
const note = ref('');
const touch = matchMedia('(pointer:coarse)').matches;
const example = ref<'pe01' | 'r7'>('pe01');
const planet = computed(() => !filename.value && example.value === 'pe01');
const plates = computed(() => (planet.value ? planetPlates : radialPlates));
const pins = computed(() => (planet.value ? planetPins : radialPins));
const storageKey = computed(() => 'forge-' + example.value + '-1');
const name = computed(
  () =>
    filename.value ||
    (planet.value
      ? t('行星发动机', 'Planetary engine')
      : t('七缸星形发动机', 'Seven-cylinder radial')),
);
const groupNames = computed<Record<string, string>>(() =>
  planet.value
    ? {
        A: t('动力基座', 'Power base'),
        B: t('环形喷口', 'Nozzle'),
        C: t('铰支座', 'Pivot mounts'),
        D: t('承力支臂', 'Support arms'),
        E: t('锚固工区', 'Anchor works'),
        M: t('网格', 'Meshes'),
      }
    : {
        A: t('核心总成', 'Core assembly'),
        B: t('气缸组', 'Barrels'),
        C: t('缸盖与推杆', 'Cylinder heads'),
        D: t('进排气系统', 'Manifolds'),
        E: t('活塞与连杆', 'Piston assemblies'),
        M: t('网格', 'Meshes'),
      },
);
const atlas = ref('');
const guides = ref(false);
const triangles = computed(() =>
  parts.value.reduce((sum, p) => sum + p.triangles, 0),
);
const currentPlate = computed(() => {
  const visible = parts.value.filter((p) => !s.value.hidden.includes(p.id));
  if (visible.length === parts.value.length) return '';
  return visible.length && visible.every((p) => p.group === visible[0].group)
    ? visible[0].group
    : null;
});
function showPlate(group: string) {
  changeMode('select');
  choose('');
  s.value.cut = false;
  s.value.hidden = group
    ? parts.value.filter((p) => p.group !== group).map((p) => p.id)
    : [];
  s.value.ghost = [];
  sync();
  viewer.value?.fit();
}
const callouts = shallowRef<
  { id: string; x: number; y: number; endX: number; endY: number }[]
>([]);
function updatePins(v: Viewer) {
  if (
    !guides.value ||
    loading.value ||
    filename.value ||
    s.value.hidden.length ||
    s.value.cut ||
    w.mode !== 'select' ||
    w.marks.length ||
    s.value.selected.length
  ) {
    if (callouts.value.length) callouts.value = [];
    return;
  }
  const {
    offsetLeft: left,
    offsetTop: top,
    clientWidth: width,
    clientHeight: height,
  } = frame.value!;
  const span = Math.min(width, height);
  const next: typeof callouts.value = [];
  for (const pin of pins.value) {
    const point = v.projectAnchor(pin.id, pin.anchor);
    if (!point) continue;
    const [x, y] = point;
    const endX = x + span * pin.dx,
      endY = Math.max(top + 22, y + span * pin.dy);
    if (
      y < top ||
      y > top + height ||
      x < left ||
      x > left + width ||
      Math.min(endX - left, left + width - endX, top + height - endY) < 18 ||
      next.some((p) => Math.hypot(endX - p.endX, endY - p.endY) < 42)
    )
      continue;
    next.push({ id: pin.id, x, y, endX, endY });
  }
  if (
    next.length !== callouts.value.length ||
    next.some(
      (p, i) =>
        p.id !== callouts.value[i].id ||
        p.x !== callouts.value[i].x ||
        p.y !== callouts.value[i].y ||
        p.endX !== callouts.value[i].endX ||
        p.endY !== callouts.value[i].endY,
    )
  )
    callouts.value = next;
}
const groups = computed(() =>
  Object.keys(groupNames.value)
    .map((id) => ({
      id,
      name: groupNames.value[id],
      items: parts.value.filter(
        (p) =>
          p.group === id &&
          (p.id + p.name + groupNames.value[id])
            .toLowerCase()
            .includes(query.value.trim().toLowerCase()),
      ),
    }))
    .filter((g) => g.items.length),
);
const selected = computed(() =>
  parts.value.filter((p) => s.value.selected.includes(p.id)),
);
const active = computed(() => selected.value.at(-1));
const modes: [Mode, string][] = [
  ['distance', t('两点距离', 'Distance')],
  ['angle', t('三点夹角', 'Angle')],
  ['height', t('点到平面', 'Point to plane')],
  ['area', t('多边形面积', 'Polygon area')],
];
const measuring = computed(() => !['select', 'note'].includes(w.mode));
const views: [View, string][] = [
  ['iso', t('轴测', 'ISO')],
  ['front', t('正视', 'Front')],
  ['top', t('俯视', 'Top')],
  ['right', t('右视', 'Right')],
  ['back', t('后视', 'Back')],
  ['bottom', t('仰视', 'Bottom')],
  ['left', t('左视', 'Left')],
];
const hints = computed(
  () =>
    ({
      distance: t('依次点击两个表面点', 'Pick two surface points'),
      angle: t(
        '依次点击三点，第二点为顶点',
        'Pick three points, vertex second',
      ),
      height: t('先选参考面，再选目标点', 'Pick a plane, then a point'),
      area: t('沿同一平面依次取点', 'Pick coplanar points in order'),
      note: t('输入文字后点击模型', 'Enter a note and pick a point'),
      select: touch
        ? t('单指旋转 · 双指缩放或平移', 'Drag to rotate · Pinch to zoom')
        : t(
            '拖动旋转 · 滚轮缩放 · 右键平移',
            'Drag to orbit · Scroll to zoom · Right drag to pan',
          ),
    })[w.mode],
);
let timer = 0,
  animation = 0,
  alive = true;
function notify(msg: string) {
  message.value = msg;
  clearTimeout(timer);
  timer = window.setTimeout(() => (message.value = ''), 3200);
}
function choose(id: string, multi = false, focus = false) {
  w.select(id, multi);
  if (id) {
    collapsed.value = collapsed.value.filter((k) => k !== id[0]);
    if (focus) viewer.value?.fit('iso', id);
    nextTick(() => {
      const item = document.getElementById('part-' + id);
      item?.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    });
  }
}
function changeMode(mode: Mode) {
  w.tool(mode);
  panel.value = '';
}
function complete() {
  const pts = w.pending;
  if (w.mode === 'area' && pts.length < 3) return;
  const mark = {
    mode: w.mode,
    hits: pts,
    note: w.mode === 'note' ? note.value.trim() : undefined,
  };
  if (!mark.note && !Number.isFinite(read(mark))) {
    notify(t('请选择不同的点', 'Choose distinct points'));
    w.pending = [];
    return;
  }
  w.marks.push(mark);
  w.pending = [];
  note.value = '';
}
function hit(h: Hit | null, multi: boolean, focus: boolean) {
  if (w.mode === 'select') {
    choose(h?.id ?? '', multi, focus);
    return;
  }
  if (!h) return;
  if (w.mode === 'note' && !note.value.trim()) {
    notify(t('请先输入标注文字', 'Enter a note first'));
    return;
  }
  w.pending.push(h);
  if (
    w.mode !== 'area' &&
    w.pending.length === (w.mode === 'angle' ? 3 : w.mode === 'note' ? 1 : 2)
  )
    complete();
}
function read(mark: Mark) {
  return measure(
    mark.mode,
    mark.hits.map((h) => viewer.value!.toWorld(h)),
    new Vector3(...mark.hits[0].normal),
  );
}
function label(mark: Mark) {
  return mark.note || formatMeasure(mark.mode, read(mark), planet.value);
}
const marks = ref<
  { label: string; coords: number[][]; line: string; x: number; y: number }[]
>([]);
const compass = ref<number[][]>([]);
const cube = computed(() => {
  const [x, y, z] = compass.value;
  if (!z) return '';
  // Convert the view rotation from Y-up to CSS Y-down coordinates.
  return (
    'matrix3d(' +
    [
      x[0],
      -x[1],
      x[2],
      0,
      -y[0],
      y[1],
      -y[2],
      0,
      z[0],
      -z[1],
      z[2],
      0,
      0,
      0,
      0,
      1,
    ].join(',') +
    ')'
  );
});
const faceTransforms = [
  'rotateY(0deg)',
  'rotateX(90deg)',
  'rotateY(90deg)',
  'rotateY(180deg)',
  'rotateX(-90deg)',
  'rotateY(-90deg)',
];
function overlay() {
  const v = viewer.value;
  if (!v || w.lab) return;
  updatePins(v);
  const dirs = axes.map((a) => v.axisVector(a));
  if (
    dirs.some(
      (p, i) =>
        p[0] !== compass.value[i]?.[0] || p[1] !== compass.value[i]?.[1],
    )
  )
    compass.value = dirs;
  if (!w.marks.length && !w.pending.length && !marks.value.length) return;
  const entries = [...w.marks];
  const placed: { x: number; y: number }[] = [];
  if (w.pending.length) entries.push({ mode: w.mode, hits: w.pending });
  const next = entries.flatMap((m, i) => {
    const p = m.hits.map((h) => v.project(h.point, h.id));
    if (p.some((x) => !x)) return [];
    const coords = p as number[][];
    if (m.mode === 'height' && m.hits.length === 2) {
      const [a, b] = m.hits;
      const normal = new Vector3(...a.normal);
      const pt = v.toWorld(b);
      pt.addScaledVector(normal, -pt.clone().sub(v.toWorld(a)).dot(normal));
      const screen = v.projectWorld(pt);
      if (screen) coords[0] = screen;
    }
    const line = (m.mode === 'area' ? [...coords, coords[0]] : coords)
      .map((c) => c.join(','))
      .join(' ');
    const [anchor, top] = coords.at(-1)!;
    const x = Math.max(62, Math.min(anchor, host.value!.clientWidth - 62));
    let y = top;
    // Reserve a row for each label when several tools share an endpoint.
    for (let row = 0; row <= placed.length; row++) {
      y = top + (top > host.value!.clientHeight / 2 ? -1 : 1) * row * 30;
      if (
        !placed.some((p) => Math.abs(p.x - x) < 112 && Math.abs(p.y - y) < 29)
      )
        break;
    }
    placed.push({ x, y });
    return [
      { label: i === w.marks.length ? '' : label(m), coords, line, x, y },
    ];
  });
  if (JSON.stringify(marks.value) !== JSON.stringify(next)) marks.value = next;
}
function sync() {
  const v = viewer.value;
  if (!v || !parts.value.length) return;
  v.snap = w.snap;
  v.bvh = w.bvh;
  path.value = v.update(s.value);
}
watch([s, () => w.snap, () => w.bvh], sync, { deep: true });
watch(
  () => w.ortho,
  (on) => viewer.value?.projection(on),
);
watch(
  () => w.lab,
  (on) => {
    stop();
    changeMode('select');
    viewer.value?.showLab(on);
    sync();
    panel.value = on ? 'right' : '';
  },
);
watch(
  () => w.marks,
  (items) => {
    if (!filename.value && !loading.value)
      try {
        localStorage.setItem(storageKey.value, JSON.stringify(items));
      } catch {
        notify(t('无法保存到浏览器', 'Local storage unavailable'));
      }
  },
  { deep: true },
);
function stop() {
  cancelAnimationFrame(animation);
}
function explode(target: number) {
  stop();
  const start = performance.now(),
    base = s.value.explode;
  const tick = (now: number) => {
    const x = Math.min(1, (now - start) / 700);
    s.value.explode = base + (target - base) * x * x * (3 - 2 * x);
    if (x < 1) animation = requestAnimationFrame(tick);
  };
  if (matchMedia('(prefers-reduced-motion: reduce)').matches)
    s.value.explode = target;
  else animation = requestAnimationFrame(tick);
  viewer.value?.frameExplosion(target);
}
function reset() {
  stop();
  const saved = w.marks;
  w.$reset();
  guides.value = !planet.value;

  w.marks = saved;
  query.value = '';
  panel.value = '';
  viewer.value?.projection(false);
  sync();
  viewer.value?.fit('iso', undefined, false);
}
async function load(file?: File, sample = example.value) {
  if (loading.value && parts.value.length) return;
  stop();
  loading.value = true;
  failed.value = false;
  try {
    const v = viewer.value!;
    const list = await v.load(!!props.english, file, sample);
    if (!alive) return;
    example.value = sample;
    filename.value = file?.name || '';
    collapsed.value = planet.value ? ['B', 'C', 'D', 'E'] : ['C', 'D', 'E'];
    parts.value = list;
    bookmark.value = undefined;
    reset();
    atlas.value = '';
    if (!file) {
      try {
        atlas.value = v.catalogue();
      } catch {
        /* Keep text navigation on memory-constrained devices. */
      }
      s.value.explode = planet.value ? 0 : 0.45;
      sync();
      v.fit('iso', undefined, false);
    }
    w.marks = [];
    if (!file)
      try {
        const saved = JSON.parse(
          localStorage.getItem(storageKey.value) || '[]',
        ) as Mark[];
        w.marks = saved.filter(
          (m) =>
            m.hits.length &&
            m.hits.every(
              (h) =>
                list.some((p) => p.id === h.id) &&
                h.point.length === 3 &&
                h.normal.length === 3,
            ),
        );
      } catch {
        w.marks = [];
      }

    sync();
  } catch (e) {
    console.error(e);
    if (parts.value.length)
      notify(
        t(
          '无法读取，请使用资源内嵌的静态 GLB',
          'Use a static GLB with embedded assets',
        ),
      );
    else failed.value = true;
  } finally {
    loading.value = false;
    if (input.value) input.value.value = '';
  }
}
function retry() {
  window.location.reload();
}
function fullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else
    document.documentElement
      .requestFullscreen()
      ?.catch(() => notify(t('浏览器不支持全屏', 'Fullscreen unavailable')));
}
function changed() {
  full.value = !!document.fullscreenElement;
}
function key(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    panel.value = '';
    changeMode('select');
  }
}
onMounted(async () => {
  try {
    const v = (viewer.value = new Viewer(host.value!, frame.value!));
    v.onHit = hit;
    v.onStats = (x) => (stats.value = x);
    v.onRender = overlay;
    document.addEventListener('fullscreenchange', changed);
    document.addEventListener('keydown', key);
    await load();
  } catch (e) {
    console.error(e);
    loading.value = false;
    failed.value = true;
  }
});
onBeforeUnmount(() => {
  alive = false;
  stop();
  clearTimeout(timer);
  document.removeEventListener('fullscreenchange', changed);
  document.removeEventListener('keydown', key);
  viewer.value?.dispose();
});
</script>
<template>
  <div class="forge">
    <header>
      <a
        class="back"
        :href="english ? '/en/projects/' : '/projects/'"
        :title="t('返回项目', 'Projects')"
        ><ArrowLeft
      /></a>
      <div class="brand">
        <svg viewBox="0 0 32 32" fill="currentColor" aria-hidden="true">
          <path
            d="M1 8 16 1l15 7-15 7zM1 13l4-2 11 5 11-5 4 2-15 8zM1 19l4-2 11 5 11-5 4 2-15 8z"
          /></svg
        >Forge3D
      </div>
      <nav>
        <button :class="{ on: !w.lab }" :disabled="busy" @click="w.lab = false">
          {{ t('装配查看', 'Assembly') }}</button
        ><button
          :class="{ on: w.lab }"
          :disabled="loading || failed"
          @click="w.lab = true"
        >
          <Activity />{{ t('性能实验室', 'Lab') }}
        </button>
      </nav>
      <div class="grow"></div>
      <label class="model-switch" v-if="!w.lab">
        <select
          :aria-label="t('切换示例模型', 'Choose example')"
          :disabled="loading || failed"
          :value="filename ? 'local' : example"
          @change="
            load(
              undefined,
              ($event.target as HTMLSelectElement).value === 'r7'
                ? 'r7'
                : 'pe01',
            )
          "
        >
          <option v-if="filename" value="local" disabled>GLB</option>
          <option value="pe01">PE-01</option>
          <option value="r7">R7</option>
        </select>
        <ChevronDown />
      </label>
      <button
        v-if="!w.lab"
        class="open"
        :title="t('在本地打开静态 GLB', 'Open static GLB locally')"
        :disabled="loading || failed"
        @click="input?.click()"
      >
        <FolderOpen /><span>{{ t('打开 GLB', 'Open GLB') }}</span>
      </button>
      <input
        type="file"
        ref="input"
        hidden
        accept=".glb"
        @change="input?.files?.[0] && load(input.files[0])"
      />
      <a
        class="lang"
        :href="english ? '/experiments/forge3d/' : '/en/experiments/forge3d/'"
        >{{ english ? '中' : 'EN' }}</a
      >
      <button
        v-if="!!host?.requestFullscreen"
        class="fullscreen"
        :title="t('全屏', 'Fullscreen')"
        @click="fullscreen"
      >
        <Minimize v-if="full" /><Maximize v-else />
      </button>
    </header>
    <div
      class="work"
      :class="{ lab: w.lab, planet, example: !w.lab && !filename }"
      :data-panel="!w.lab && panel ? panel : undefined"
    >
      <div class="shade" v-if="w.lab && panel" @click="panel = ''"></div>
      <GlassPanel
        as="aside"
        v-if="!w.lab"
        class="tree"
        :class="{ shown: panel === 'left' }"
      >
        <h2>
          <Layers />{{ t('模型结构', 'Model tree')
          }}<small>{{ parts.length }}</small
          ><button
            class="drawer-control"
            :aria-label="t('关闭', 'Close')"
            @click="panel = ''"
          >
            <X />
          </button>
        </h2>
        <div class="search">
          <Search /><input
            v-model="query"
            :placeholder="t('搜索构件或编号', 'Find part or ID')"
          />
        </div>
        <div class="scroll">
          <button
            class="root"
            @click="
              choose('');
              viewer?.fit();
            "
          >
            <Boxes />{{ name }}
          </button>
          <template v-for="g in groups" :key="g.id">
            <button class="group" @click="collapsed = toggle(collapsed, g.id)">
              <ChevronRight
                v-if="collapsed.includes(g.id) && !query"
              /><ChevronDown v-else />{{ g.name
              }}<small>{{ g.items.length }}</small>
            </button>
            <template v-if="!collapsed.includes(g.id) || query">
              <div
                class="row"
                v-for="p in g.items"
                :key="p.id"
                :id="'part-' + p.id"
                :class="{
                  chosen: s.selected.includes(p.id),
                  muted: s.hidden.includes(p.id),
                }"
              >
                <button
                  @click="
                    choose(
                      p.id,
                      $event.ctrlKey || $event.shiftKey || $event.metaKey,
                    )
                  "
                  @dblclick="viewer?.fit('iso', p.id)"
                  :title="p.name"
                >
                  <Box /> <span>{{ p.name }}</span>
                </button>
                <button
                  :title="t('切换可见性', 'Visibility')"
                  @click="s.hidden = toggle(s.hidden, p.id)"
                >
                  <EyeOff v-if="s.hidden.includes(p.id)" /><Eye v-else />
                </button>
              </div>
            </template>
          </template>
          <p v-if="!groups.length">
            {{ t('没有匹配的构件', 'No matching parts') }}
          </p>
        </div>
        <button
          class="restore"
          @click="
            s.hidden = [];
            s.ghost = [];
            query = '';
          "
        >
          <Eye />{{ t('显示全部', 'Show all') }}
          {{ s.hidden.length ? '(' + s.hidden.length + ')' : '' }}
        </button>
        <button v-if="filename" class="restore" @click="load()">
          <RotateCcw />{{ t('返回示例模型', 'Load example') }}
        </button>
      </GlassPanel>
      <div class="stage">
        <div class="legend" v-if="!w.lab">
          <div class="identity">
            <strong>{{ filename ? 'GLB' : planet ? 'PE-01' : 'R7' }}</strong>
            <h1 :title="name">{{ name }}</h1>
            <div class="spec">
              {{ parts.length }} PARTS &nbsp;/&nbsp;
              {{ triangles.toLocaleString() }} TRIS
            </div>
          </div>
          <GlassPanel class="disassembly">
            <button
              class="play"
              :title="
                s.explode >= 1 ? t('装配', 'Assemble') : t('拆解', 'Explode')
              "
              @click="explode(s.explode >= 1 ? 0 : 1)"
            >
              <RotateCcw v-if="s.explode >= 1" /><Play
                v-else
                fill="currentColor"
              />
            </button>
            <label
              >{{ t('拆解进度', 'Explode')
              }}<output>{{ Math.round(s.explode * 100) }}%</output>
              <input
                type="range"
                min="0"
                max="1"
                step=".01"
                v-model.number="s.explode"
                @pointerdown="stop"
                @keydown="stop"
                @change="viewer?.frameExplosion(s.explode)"
                :style="{ '--progress': s.explode * 100 + '%' }"
                :aria-label="t('拆解进度', 'Explode')"
              />
            </label>
          </GlassPanel>
          <div class="actions">
            <button @click="reset">
              <RotateCcw />{{ t('复位', 'Reset') }}
            </button>
            <button
              v-if="!filename"
              :aria-pressed="guides"
              @click="guides = !guides"
              :class="{ muted: !guides }"
            >
              <Tags />{{ t('编号', 'Pins') }}
            </button>
            <button v-else @click="load()">{{ t('示例', 'Example') }}</button>
          </div>
        </div>
        <div class="scene">
          <div ref="frame" class="frame" aria-hidden="true"></div>
          <div
            class="viewport"
            ref="host"
            :class="{ cross: w.mode !== 'select' }"
          ></div>
          <template v-if="!w.lab">
            <svg class="overlay" v-if="marks.length">
              <g v-for="(m, i) in marks" :key="i">
                <line
                  v-if="m.label"
                  :x1="m.coords.at(-1)![0]"
                  :y1="m.coords.at(-1)![1]"
                  :x2="m.x"
                  :y2="m.y - 12"
                  stroke="#ffbf4d"
                  stroke-width="1"
                />
                <polyline
                  :points="m.line"
                  fill="none"
                  stroke="#ffbf4d"
                  stroke-width="2"
                />
                <circle
                  v-for="(p, j) in m.coords"
                  :key="j"
                  :cx="p[0]"
                  :cy="p[1]"
                  r="4"
                  fill="#ffbf4d"
                  stroke="white"
                  stroke-width="2"
                />
              </g>
            </svg>
            <template v-for="(m, i) in marks" :key="i"
              ><span
                v-if="m.label"
                class="tag"
                :style="{ left: m.x + 'px', top: m.y + 'px' }"
                >{{ m.label }}</span
              ></template
            >
            <svg v-if="callouts.length" class="overlay guides">
              <g v-for="p in callouts" :key="p.id">
                <polyline
                  :points="
                    [
                      p.x,
                      p.y,
                      p.x + Math.abs(p.endY - p.y) * Math.sign(p.endX - p.x),
                      p.endY,
                      p.endX,
                      p.endY,
                    ].join(' ')
                  "
                />
                <circle :cx="p.x" :cy="p.y" r="3.5" />
              </g>
            </svg>
            <button
              v-for="p in callouts"
              :key="p.id"
              class="pin"
              :style="{ left: p.endX + 'px', top: p.endY + 'px' }"
              :title="parts.find((part) => part.id === p.id)?.name"
              @click="
                choose(p.id);
                panel = 'right';
              "
            >
              {{
                String(pins.findIndex((pin) => pin.id === p.id) + 1).padStart(
                  2,
                  '0',
                )
              }}
            </button>
          </template>
        </div>
        <template v-if="!w.lab">
          <GlassPanel
            class="toolbar"
            :style="{ '--tool': w.mode === 'note' ? 4 : measuring ? 2 : 1 }"
          >
            <span class="lens" aria-hidden="true"></span>
            <button
              class="drawer-control"
              :title="t('模型结构', 'Tree')"
              :aria-expanded="panel === 'left'"
              @click="panel = panel === 'left' ? '' : 'left'"
            >
              <Layers />{{ t('结构', 'Tree') }}
            </button>
            <button
              :class="{ active: w.mode === 'select' }"
              :aria-pressed="w.mode === 'select'"
              @click="changeMode('select')"
            >
              <MousePointer2 />{{ t('选择', 'Select') }}
            </button>
            <button
              :class="{ active: measuring }"
              :aria-pressed="measuring"
              @click="changeMode(measuring ? 'select' : 'distance')"
            >
              <Ruler />{{ t('测量', 'Measure') }}
            </button>
            <button
              class="section-tool"
              :aria-pressed="s.cut"
              :class="{ active: s.cut }"
              @click="s.cut = !s.cut"
            >
              <Slice />{{ t('剖切', 'Section') }}
            </button>
            <button
              :class="{ active: w.mode === 'note' }"
              :aria-pressed="w.mode === 'note'"
              @click="changeMode(w.mode === 'note' ? 'select' : 'note')"
            >
              <MessageSquarePlus />{{ t('标注', 'Note') }}
            </button>
            <button
              class="drawer-control"
              :title="t('属性', 'Inspector')"
              :aria-expanded="panel === 'right'"
              @click="panel = panel === 'right' ? '' : 'right'"
            >
              <SlidersHorizontal />{{ t('属性', 'Info') }}
            </button>
          </GlassPanel>
          <div
            class="secondary"
            v-if="w.mode !== 'select' || (s.cut && !s.boxCut)"
          >
            <div v-if="measuring">
              <select v-model="w.mode" @change="w.pending = []">
                <option v-for="[k, n] in modes" :key="k" :value="k">
                  {{ n }}
                </option>
              </select>
              <label
                ><input type="checkbox" v-model="w.snap" />{{
                  t('吸附', 'Snap')
                }}</label
              >
              <button
                v-if="w.mode === 'area'"
                :disabled="w.pending.length < 3"
                @click="complete"
              >
                <Check />{{ t('完成', 'Finish') }}
              </button>
              <button
                @click="
                  w.pending.length ? (w.pending = []) : changeMode('select')
                "
              >
                <X />
              </button>
            </div>
            <div v-if="w.mode === 'note'">
              <input
                v-model="note"
                maxlength="42"
                :placeholder="t('输入标注内容', 'Enter a note')"
              /><button @click="changeMode('select')"><X /></button>
            </div>
            <div v-if="s.cut && !s.boxCut">
              <button
                v-for="axis in axes"
                :key="axis"
                @click="s.axis = axis"
                :class="{ active: s.axis === axis }"
              >
                {{ axis.toUpperCase() }}
              </button>
              <input
                type="range"
                min="0"
                max="1"
                step=".005"
                v-model.number="s.position"
                :aria-label="t('剖切位置', 'Section offset')"
              />
              <button :title="t('反转', 'Flip')" @click="s.flip = !s.flip">
                <FlipHorizontal2 />
              </button>
              <button @click="s.cut = false"><X /></button>
            </div>
          </div>
          <div class="viewcube" :style="{ transform: cube }">
            <button
              v-for="([id, text], i) in views.slice(1)"
              :key="id"
              :style="{ transform: faceTransforms[i] + ' translateZ(22px)' }"
              @click="viewer?.fit(id)"
            >
              {{ text }}
            </button>
          </div>
          <svg class="axis" viewBox="0 0 82 82">
            <g
              v-for="(d, i) in compass"
              :key="i"
              :style="{ color: ['#e04c41', '#179563', '#3467df'][i] }"
            >
              <line
                x1="41"
                y1="41"
                :x2="41 + d[0] * 28"
                :y2="41 - d[1] * 28"
                stroke="currentColor"
                stroke-width="2"
              />
              <circle
                :cx="41 + d[0] * 28"
                :cy="41 - d[1] * 28"
                r="8"
                fill="currentColor"
              />
              <text
                :x="41 + d[0] * 28"
                :y="44 - d[1] * 28"
                fill="white"
                text-anchor="middle"
                font-size="9"
              >
                {{ axes[i].toUpperCase() }}
              </text>
            </g>
          </svg>
        </template>
        <div v-if="w.lab" class="labtitle">
          <Activity />{{ t('螺栓阵列', 'Fastener array')
          }}<button class="drawer-control" @click="panel = 'right'">
            <SlidersHorizontal />
          </button>
        </div>
        <div v-if="loading || failed" class="loading">
          <Boxes />{{
            loading
              ? t('正在加载模型…', 'Loading assembly…')
              : t(
                  '加载失败，请检查网络及 WebGL 2 支持',
                  'Check your connection and WebGL 2 support',
                )
          }}<button v-if="failed" @click="retry()">
            {{ t('重试', 'Retry') }}
          </button>
        </div>
        <div class="hint" v-if="!loading && !failed && !w.lab">
          <Mouse />{{ message || hints
          }}<span v-if="w.pending.length"> · {{ w.pending.length }}</span>
        </div>
        <GlassPanel class="bottom" v-if="!busy">
          <button :title="t('适应窗口', 'Fit')" @click="viewer?.fit()">
            <Scan />
          </button>
          <button @click="w.ortho = !w.ortho" :class="{ active: w.ortho }">
            <Axis3D />{{
              w.ortho ? t('正交', 'Ortho') : t('透视', 'Perspective')
            }}
          </button>
          <select
            @change="
              viewer?.fit(($event.target as HTMLSelectElement).value as View);
              ($event.target as HTMLSelectElement).selectedIndex = 0;
            "
            :aria-label="t('选择视角', 'View')"
          >
            <option disabled selected>{{ t('视角', 'View') }}</option>
            <option v-for="[k, n] in views" :key="k" :value="k">{{ n }}</option>
          </select>
          <button
            v-if="!w.lab"
            :title="t('保存当前视角', 'Save camera')"
            @click="
              bookmark = viewer?.bookmark();
              notify(t('视角已保存', 'View saved'));
            "
          >
            <Bookmark />
          </button>
          <button v-if="bookmark && !w.lab" @click="viewer?.restore(bookmark)">
            {{ t('恢复', 'Recall') }}
          </button>
        </GlassPanel>
      </div>
      <div class="catalogue" v-if="!w.lab && !filename">
        <button
          v-for="(plate, i) in plates"
          :key="plate.group"
          :aria-pressed="currentPlate === plate.group"
          @click="showPlate(plate.group)"
        >
          <span class="index">0{{ i + 1 }}</span>
          <span
            v-if="atlas"
            class="thumbnail"
            :style="{
              backgroundImage: 'url(' + atlas + ')',
              backgroundPosition: (i * 100) / (plates.length - 1) + '% center',
            }"
          ></span>
          {{ groupNames[plate.group] || t('整机', 'Assembly') }}
        </button>
      </div>
      <GlassPanel
        as="aside"
        class="properties"
        :class="{ shown: panel === 'right' }"
      >
        <h2>
          <SlidersHorizontal />{{
            w.lab ? t('实验参数', 'Lab settings') : t('属性面板', 'Inspector')
          }}<button
            class="drawer-control"
            :aria-label="t('关闭', 'Close')"
            @click="panel = ''"
          >
            <X />
          </button>
        </h2>
        <LabPanel
          v-if="w.lab && viewer"
          :viewer="viewer"
          :english="!!english"
          @busy="busy = $event"
        />
        <template v-else>
          <section>
            <div class="modelid">
              {{
                active?.id ||
                (filename ? 'GLB' : planet ? 'PE-01  /  GLB' : 'R7  /  GLB')
              }}
            </div>
            <h3>{{ active?.name || name }}</h3>
            <label
              >{{ t('构件', 'Parts')
              }}<b>{{ selected.length || parts.length }}</b></label
            >
            <label
              >{{ t('三角面', 'Triangles')
              }}<b>{{
                (selected.length ? selected : parts)
                  .reduce((a, b) => a + b.triangles, 0)
                  .toLocaleString()
              }}</b></label
            >
            <template v-if="active">
              <label v-for="(n, i) in active.size" :key="i"
                >{{ axes[i].toUpperCase()
                }}<b>{{
                  planet ? (n / 1000).toFixed(1) + ' m' : n.toFixed(1) + ' mm'
                }}</b></label
              >
              <p>{{ active.materials.join(' · ') }}</p>
              <div class="pair">
                <button
                  class="outline"
                  @click="
                    viewer?.fit('iso', active.id);
                    panel = '';
                  "
                >
                  <Focus />{{ t('聚焦', 'Focus') }}
                </button>
                <button
                  class="outline"
                  @click="
                    s.hidden = s.hidden.length
                      ? []
                      : parts
                          .filter((p) => !s.selected.includes(p.id))
                          .map((p) => p.id)
                  "
                >
                  <Box />{{
                    s.hidden.length
                      ? t('还原', 'Show all')
                      : t('隔离', 'Isolate')
                  }}
                </button>
                <button
                  class="outline"
                  @click="s.ghost = toggle(s.ghost, active.id)"
                >
                  <Blend />{{ t('透明', 'Ghost') }}
                </button>
                <button class="outline" @click="choose('')">
                  <X />{{ t('取消', 'Clear') }}
                </button>
              </div>
            </template>
            <p v-else>
              {{
                t(
                  '点击零件查看尺寸与材质，双击聚焦。按 Shift 可多选。',
                  'Click to inspect, double-click to focus. Shift-click to select multiple parts.',
                )
              }}
            </p>
          </section>
          <section>
            <h3>
              <Expand />{{ t('爆炸视图', 'Exploded view')
              }}<b>{{ Math.round(s.explode * 100) }}%</b>
            </h3>
            <input
              type="range"
              min="0"
              max="1"
              step=".01"
              v-model.number="s.explode"
              @pointerdown="stop"
              @change="viewer?.frameExplosion(s.explode)"
              :aria-label="t('爆炸系数', 'Explode')"
            />
            <div class="pair">
              <button class="outline" @click="explode(0)">
                <RotateCcw />{{ t('装配', 'Assemble') }}</button
              ><button class="primary" @click="explode(1)">
                <Play />{{ t('拆解', 'Explode') }}
              </button>
            </div>
          </section>
          <section v-if="s.cut">
            <h3><Slice />{{ t('剖切分析', 'Section analysis') }}</h3>
            <label
              >{{ t('包围盒剖切', 'Clip box')
              }}<input type="checkbox" v-model="s.boxCut"
            /></label>
            <template v-if="s.boxCut">
              <label v-for="(a, i) in axes" :key="a"
                >{{ a.toUpperCase()
                }}<input
                  type="range"
                  min=".01"
                  max="1"
                  step=".01"
                  v-model.number="s.extents[i]"
              /></label>
            </template>
            <template v-else>
              <label
                >{{ t('截面填充', 'Hatched cap')
                }}<input type="checkbox" v-model="s.fill"
              /></label>
              <svg v-if="path" viewBox="0 0 220 150">
                <path :d="path" stroke="#ffbf4d" stroke-width="1" fill="none" />
              </svg>
              <p v-else>
                {{ t('当前平面无交线', 'No intersections') }}
              </p></template
            >
          </section>
          <section>
            <h3>
              <Ruler />{{ t('测量与标注', 'Measurements')
              }}<small>{{ w.marks.length }}</small>
            </h3>
            <p v-if="!w.marks.length">
              {{
                t(
                  '使用上方工具在模型表面取点。',
                  'Pick points using the tools above.',
                )
              }}
            </p>
            <div v-for="(m, i) in w.marks" :key="i" class="record">
              <button
                @click="
                  viewer?.fit('iso', m.hits[0].id);
                  panel = '';
                "
              >
                {{ label(m) }}</button
              ><button
                @click="w.marks.splice(i, 1)"
                :title="t('删除', 'Remove')"
              >
                <Trash2 />
              </button>
            </div>
          </section>
          <section>
            <label
              >BVH {{ t('拾取加速', 'picking')
              }}<input v-model="w.bvh" type="checkbox"
            /></label>
          </section>
        </template>
      </GlassPanel>
    </div>
    <footer>
      <span class="status"><i />WebGL 2</span
      ><span>{{ stats.fps || (stats.calls ? '<1' : '–') }} FPS</span
      ><span>{{ stats.calls }} {{ t('次绘制', 'calls') }}</span
      ><span
        >{{ stats.triangles.toLocaleString() }}
        {{ t('三角面', 'triangles') }}</span
      ><span class="pick" v-if="!w.lab"
        >{{ t('拾取', 'Pick') }} {{ stats.pick.toFixed(2) }} ms</span
      >
      <div class="grow"></div>
      <a href="/projects/forge3d/"
        >{{ t('技术说明', 'Case study (中文)') }} ↗</a
      >
    </footer>
  </div>
</template>
