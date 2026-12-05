<template>
  <svg
    class="favorite-icon"
    :class="{ active }"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    :fill="active ? 'currentColor' : 'none'"
    stroke="currentColor"
    stroke-width="1.85"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
    focusable="false"
  >
    <!-- 圆角五角星，全站收藏统一图形 -->
    <path d="M12 3.4l2.4 4.86 5.36.78-3.88 3.78.92 5.34L12 15.7l-4.8 2.46.92-5.34-3.88-3.78 5.36-.78L12 3.4z" />
  </svg>
</template>

<script setup>
defineProps({
  size: { type: [Number, String], default: 16 },
  /** true = 已收藏（实心） */
  active: { type: Boolean, default: false },
})
</script>

<style scoped>
.favorite-icon {
  display: block;
  flex-shrink: 0;
}
</style>
