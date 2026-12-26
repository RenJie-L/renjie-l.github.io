<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useId } from 'vue';

const props = withDefaults(defineProps<{ as?: 'aside' | 'div' }>(), {
  as: 'div',
});
const panel = ref<HTMLElement>();
const filterId = useId();
const map = ref('');
const reflection = ref('');
const radius = props.as === 'aside' ? 23 : 32;
let observer: ResizeObserver | undefined;

// For each pixel, find the outward normal of the rounded rim. Red and green
// encode horizontal and vertical sample offsets, with 128 meaning no shift.
function updateMap() {
  const { offsetWidth: width, offsetHeight: height } = panel.value!;
  if (!width || !height) return;

  panel.value!.style.setProperty('--glass-height', height + 'px');
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const image = ctx.createImageData(width, height);
  const light = ctx.createImageData(width, height);
  const r = Math.min(radius, width / 2, height / 2);
  const bevel = Math.min(17, r * 0.7);
  const peak = (n: number) => Math.exp(-n * n);
  const refract = CSS.supports('backdrop-filter', 'url(#glass)');
  const normal = (p: number, size: number) =>
    p - Math.max(r, Math.min(p, size - r));

  for (let y = 0; y < height; y++) {
    const dy = normal(y + 0.5, height);
    for (let x = 0; x < width; x++) {
      const dx = normal(x + 0.5, width);
      const distance = Math.hypot(dx, dy);
      const depth = Math.max(0, r - distance);
      const t = Math.min(1, depth / bevel);
      const i = (x + y * width) * 4;
      const nx = dx / (distance || 1),
        ny = dy / (distance || 1);
      // The thicker centre magnifies the backdrop. The rim bends it back
      // inward with a steeper slope so a stripe folds around each end.
      const bend = 112 * (1 - t) ** 2.3;
      image.data[i] = 128 - nx * bend - (x / width - 0.5) * 27;
      image.data[i + 1] = 128 - ny * bend - (y / height - 0.5) * 27;
      image.data[i + 3] = 255;

      // Sample two broad studio lights and focus their reflections at
      // different depths. Keep this layer independent of the backdrop blur.
      if (t === 1) continue;
      const f = -0.56 * nx - 0.825 * ny;
      const gleam = peak((depth - 1.1) / 0.95) * (0.24 + 0.74 * Math.abs(f));
      const caustic =
        peak((depth - 3.7 - 1.7 * ny) / 2.5) * (0.11 + 0.28 * Math.max(0, -f));
      const rim = Math.pow(1 - t, 2) * (0.18 + 0.23 * Math.max(0, f));
      light.data[i] = 120 + 135 * gleam + 80 * rim;
      light.data[i + 1] = 203 + 52 * gleam;
      light.data[i + 2] = 255;
      light.data[i + 3] = Math.min(240, (gleam + caustic + rim) * 213);
    }
  }
  ctx.putImageData(image, 0, 0);
  if (refract) map.value = canvas.toDataURL();
  ctx.putImageData(light, 0, 0);
  reflection.value = canvas.toDataURL();
}

onMounted(() => {
  if (matchMedia('(prefers-reduced-transparency: reduce)').matches) return;
  observer = new ResizeObserver(updateMap);
  observer.observe(panel.value!);
});
onBeforeUnmount(() => observer?.disconnect());
</script>

<template>
  <component
    :is="props.as"
    ref="panel"
    :class="props.as === 'aside' ? 'glass-drawer' : 'glass'"
    :style="{
      borderRadius: radius + 'px',
      '--rim-light': reflection ? `url(${reflection})` : undefined,
      '--refraction': map ? `url(#${filterId})` : undefined,
    }"
  >
    <svg
      v-if="map"
      width="0"
      height="0"
      aria-hidden="true"
      style="position: absolute"
    >
      <filter
        :id="filterId"
        x="0%"
        y="0%"
        width="100%"
        height="100%"
        color-interpolation-filters="sRGB"
      >
        <feImage :href="map" result="offsets" preserveAspectRatio="none" />
        <feDisplacementMap
          in="SourceGraphic"
          in2="offsets"
          xChannelSelector="R"
          yChannelSelector="G"
          scale="64"
        />
      </filter>
    </svg>
    <slot />
  </component>
</template>
