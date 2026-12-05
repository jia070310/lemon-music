<template>
  <svg
    class="podcast-icon"
    :width="size"
    :height="size"
    viewBox="0 0 24 24"
    aria-hidden="true"
    focusable="false"
  >
    <!-- 经典播客标：双环 + 中心头像底座（对齐常见播客 App 图标） -->
    <circle cx="12" cy="12" r="9.2" fill="none" stroke="currentColor" stroke-width="2" />
    <circle cx="12" cy="12" r="5.4" fill="none" stroke="currentColor" stroke-width="2" />
    <circle cx="12" cy="10" r="1.85" fill="currentColor" />
    <path
      fill="currentColor"
      d="M8.55 18.9c.55-2.35 1.85-3.55 3.45-3.55s2.9 1.2 3.45 3.55C14.35 20.25 13.3 21 12 21s-2.35-.75-3.45-2.1z"
    />
  </svg>
</template>

<script setup>
defineProps({
  size: { type: [Number, String], default: 16 },
})
</script>

<style scoped>
.podcast-icon {
  display: block;
  flex-shrink: 0;
}
</style>
