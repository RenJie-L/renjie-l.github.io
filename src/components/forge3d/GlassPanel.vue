<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, useId } from 'vue';

const panel = ref<HTMLDivElement>();
const filterId = useId();
const map = ref('');
const radius = 32;
let observer: ResizeObserver | undefined;

// For each pixel, find the outward normal of the rounded rim. Red and green
// encode horizontal and vertical sample offsets, with 128 meaning no shift.
function updateMap() {
  const { offsetWidth: width, offsetHeight: height } = panel.value!;
  if (!width || !height) return;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const image = ctx.createImageData(width, height);
  const r = Math.min(radius, width / 2, height / 2);
  const normal = (p: number, size: number) =>
    p - Math.max(r, Math.min(p, size - r));

  for (let y = 0; y < height; y++) {
    const dy = normal(y + 0.5, height);
    for (let x = 0; x < width; x++) {
      const dx = normal(x + 0.5, width);
      const distance = Math.hypot(dx, dy);
      const depth = Math.max(0, r - distance);
      // Magnify the centre slightly, then bend sharply in the outer 14px.
      const bend = (127 * Math.max(0, 1 - depth / 14) ** 2) / (distance || 1);
      const i = (x + y * width) * 4;
      image.data[i] = 128 - dx * bend - (x / width - 0.5) * 39;
      image.data[i + 1] = 128 - dy * bend - (y / height - 0.5) * 39;
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  map.value = canvas.toDataURL();
}

onMounted(() => {
  if (!CSS.supports('backdrop-filter', 'url(#glass)')) return;
  observer = new ResizeObserver(updateMap);
  observer.observe(panel.value!);
});
onBeforeUnmount(() => observer?.disconnect());

function reflect(event: PointerEvent) {
  if (event.pointerType !== 'mouse') return;
  const el = panel.value!;
  const { left, top } = el.getBoundingClientRect();
  el.style.setProperty('--shine-x', `${event.clientX - left}px`);
  el.style.setProperty('--shine-y', `${event.clientY - top}px`);
}
</script>

<template>
  <div
    ref="panel"
    class="glass"
    :style="{
      borderRadius: radius + 'px',
      '--refraction': map ? `url(#${filterId})` : undefined,
    }"
    @pointermove="reflect"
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
          scale="46"
        />
      </filter>
    </svg>
    <slot />
  </div>
</template>
