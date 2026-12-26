<script setup lang="ts">
import { onBeforeUnmount, reactive, ref, watch } from 'vue';
import { Download, Play, Square } from '@lucide/vue';
import { benchmark, type Result } from '../../scripts/forge3d/lab';
import type { Viewer } from '../../scripts/forge3d/Viewer';
const props = defineProps<{ viewer: Viewer; english: boolean }>();
const emit = defineEmits<{ busy: [v: boolean] }>();
const t = (cn: string, en: string) => (props.english ? en : cn);
const cfg = reactive({ side: 40, instanced: true, lod: false, cull: true });
const results = ref<Result[]>([]);
const progress = ref(-1);
const error = ref(false);
let controller: AbortController | undefined;
watch(
  cfg,
  () => {
    results.value = [];
    props.viewer.lab.build(cfg);
  },
  { immediate: true },
);
async function run() {
  if (controller) {
    controller.abort();
    return;
  }
  const v = props.viewer;
  const current = (controller = new AbortController());
  v.controls.enabled = false;
  v.fit('iso', undefined, false);
  progress.value = 0;
  results.value = [];
  error.value = false;
  emit('busy', true);
  try {
    results.value = await benchmark(
      cfg,
      v.lab,
      v.renderer,
      current.signal,
      (p) => (progress.value = p),
    );
  } catch {
    error.value = !current.signal.aborted;
  } finally {
    if (controller) {
      v.controls.enabled = true;
      v.lab.build(cfg);
      controller = undefined;
      progress.value = -1;
      emit('busy', false);
    }
  }
}
function download() {
  const url = URL.createObjectURL(
    new Blob(
      [
        JSON.stringify(
          {
            timestamp: new Date(),
            samples: 45,
            warmup: 10,
            results: results.value,
          },
          null,
          2,
        ),
      ],
      { type: 'application/json' },
    ),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = 'forge3d-benchmark.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
onBeforeUnmount(() => {
  controller?.abort();
  controller = undefined;
  props.viewer.controls.enabled = true;
  props.viewer.lab.dispose();
  emit('busy', false);
});
</script>
<template>
  <section>
    <h3>{{ t('性能实验室', 'Performance lab') }}</h3>
    <p>
      {{
        t(
          '同一阵列分两轮绘制，每轮预热 10 帧，采样 45 帧。测试时请保持窗口大小和前台状态。',
          'Two runs of the same array, 10 warm-up frames and 45 samples each. Keep this tab visible at a fixed size.',
        )
      }}
    </p>
    <fieldset :disabled="progress >= 0">
      <label
        >{{ t('螺栓数量', 'Bolts')
        }}<select v-model="cfg.side">
          <option v-for="n in [10, 40, 100]" :value="n" :key="n">
            {{ (n * n).toLocaleString() }}
          </option>
        </select></label
      >
      <label
        >InstancedMesh<input type="checkbox" v-model="cfg.instanced"
      /></label>
      <label
        >{{ t('距离分级 LOD', 'Distance LOD')
        }}<input type="checkbox" v-model="cfg.lod"
      /></label>
      <label
        >{{ t('视锥裁剪', 'Frustum culling')
        }}<input type="checkbox" v-model="cfg.cull"
      /></label>
    </fieldset>
    <button class="primary" @click="run">
      <Square v-if="progress >= 0" /><Play v-else />{{
        progress >= 0
          ? t('停止', 'Stop') + ' ' + progress + '%'
          : t('运行对比测试', 'Run benchmark')
      }}
    </button>
    <p v-if="error">
      {{ t('视口已变化，请重试。', 'Viewport changed. Please retry.') }}
    </p>
    <template v-if="results.length">
      <table>
        <thead>
          <tr>
            <th></th>
            <th>Mesh</th>
            <th>Instanced</th>
          </tr>
        </thead>
        <tbody>
          <tr
            v-for="k in ['calls', 'triangles', 'fps', 'p95'] as const"
            :key="k"
          >
            <td>{{ k === 'p95' ? 'P95 ms' : k }}</td>
            <td v-for="r in results" :key="String(r.instanced)">{{ r[k] }}</td>
          </tr>
        </tbody>
      </table>
      <p>
        {{
          t(
            '可见几何缓冲区（含实例矩阵）',
            'Visible geometry buffers incl. transforms',
          )
        }}
        {{
          results
            .map((r) => Math.round(r.geometryBytes / 1024) + ' KiB')
            .join(' / ')
        }}
      </p>
      <button class="outline" @click="download">
        <Download />{{ t('导出 JSON', 'Export JSON') }}
      </button>
    </template>
  </section>
</template>
