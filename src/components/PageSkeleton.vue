<template>
  <div class="page-skeleton" :class="`page-skeleton--${page}`" aria-hidden="true">
    <template v-if="page === 'library'">
      <div class="sk-row sk-search-bar" />
      <p class="sk-label">每日推荐</p>
      <div class="sk-block large" />
      <p class="sk-label">推荐歌单</p>
      <div class="sk-h-scroll">
        <div v-for="i in 4" :key="i" class="sk-card-h" />
      </div>
      <p class="sk-label">歌单</p>
      <div class="sk-h-scroll">
        <div v-for="i in 4" :key="`pl-${i}`" class="sk-card-h" />
      </div>
      <p class="sk-label">歌曲</p>
      <div v-for="i in 6" :key="`row-${i}`" class="sk-list-row" />
    </template>

    <template v-else-if="page === 'download'">
      <div class="sk-title" />
      <div class="sk-subtitle" />
      <div v-for="i in 5" :key="i" class="sk-list-row tall" />
    </template>

    <template v-else-if="page === 'tag' || page === 'file-manager'">
      <div class="sk-title" />
      <div class="sk-row sk-tabs" />
      <div class="sk-row sk-search-bar" />
      <div v-for="i in 7" :key="i" class="sk-tree-row" />
    </template>

    <template v-else-if="page === 'settings'">
      <div class="sk-title" />
      <div class="sk-tabs wide" />
      <div v-for="i in 4" :key="i" class="sk-block" />
    </template>

    <template v-else-if="page === 'about'">
      <div class="sk-title" />
      <div class="sk-block large" />
      <div class="sk-block" />
      <div class="sk-block" />
    </template>

    <template v-else-if="page === 'discover'">
      <p class="sk-label">发现</p>
      <div class="sk-subtitle" />
      <div class="sk-card">
        <div class="sk-row sk-search-bar" />
        <div class="sk-tabs" />
      </div>
      <div class="sk-section-title" />
      <div class="sk-discover-grid">
        <div v-for="i in 10" :key="`p-${i}`" class="sk-discover-cover" />
      </div>
      <div class="sk-section-title" />
      <div v-for="i in 4" :key="`s-${i}`" class="sk-list-row" />
      <div class="sk-section-title" />
      <div class="sk-discover-grid">
        <div v-for="i in 5" :key="`a-${i}`" class="sk-discover-cover" />
      </div>
      <div class="sk-section-title" />
      <div class="sk-h-scroll">
        <div v-for="i in 4" :key="`r-${i}`" class="sk-card-h tall" />
      </div>
    </template>

    <template v-else-if="page === 'radio' || page === 'podcasts' || page === 'mv'">
      <p class="sk-label">{{ page === 'radio' ? '柠檬电台' : (page === 'podcasts' ? '柠檬播客' : 'MV') }}</p>
      <div class="sk-subtitle" />
      <div class="sk-block large" />
      <div class="sk-section-title" />
      <div class="sk-discover-grid">
        <div v-for="i in 6" :key="`r-${i}`" class="sk-discover-cover" />
      </div>
    </template>

    <template v-else-if="page === 'plugins'">
      <div class="sk-title" />
      <div class="sk-subtitle" />
      <div class="sk-block" />
      <div v-for="i in 4" :key="`p-${i}`" class="sk-list-row tall" />
    </template>

    <template v-else>
      <div class="sk-title" />
      <div class="sk-subtitle" />
      <div class="sk-card">
        <div class="sk-row sk-search-bar" />
        <div class="sk-tabs" />
      </div>
      <div class="sk-grid">
        <div v-for="i in 6" :key="i" class="sk-grid-item" />
      </div>
    </template>
  </div>
</template>

<script setup>
defineProps({
  page: { type: String, default: 'default' },
})
</script>

<style scoped>
.page-skeleton {
  padding: 4px 0 20px;
}

.sk-label {
  margin: 8px 0 12px;
  font-size: 16px;
  font-weight: 650;
  letter-spacing: 0.04em;
  color: var(--text, #f3ebdc);
}

.sk-title,
.sk-subtitle,
.sk-row,
.sk-section-title,
.sk-card,
.sk-card-h,
.sk-list-row,
.sk-tree-row,
.sk-block,
.sk-grid-item {
  background: linear-gradient(
    90deg,
    var(--bg-elevated) 0%,
    color-mix(in srgb, var(--bg-elevated) 70%, var(--text-muted)) 50%,
    var(--bg-elevated) 100%
  );
  background-size: 200% 100%;
  animation: sk-shimmer 1.2s ease-in-out infinite;
  border-radius: 8px;
}

.sk-title {
  width: 28%;
  height: 22px;
  margin-bottom: 10px;
}

.sk-subtitle {
  width: 72%;
  height: 14px;
  margin-bottom: 18px;
  border-radius: 6px;
}

.sk-row {
  height: 42px;
  margin-bottom: 12px;
}

.sk-search-bar {
  border-radius: 22px;
  height: 44px;
}

.sk-tabs {
  height: 32px;
  width: 80%;
  border-radius: 16px;
}

.sk-tabs.wide {
  width: 100%;
  margin-bottom: 16px;
}

.sk-card {
  padding: 14px;
  margin-bottom: 18px;
  background: var(--bg-card);
  border: 1px solid var(--border-light);
  border-radius: var(--radius-lg);
}

.sk-card > .sk-row:last-child {
  margin-bottom: 0;
}

.sk-section-title {
  width: 18%;
  height: 16px;
  margin: 8px 0 12px;
}

.sk-h-scroll {
  display: flex;
  gap: 12px;
  overflow: hidden;
  margin-bottom: 20px;
}

.sk-card-h {
  flex: 0 0 108px;
  height: 132px;
  border-radius: 10px;
}

.sk-list-row {
  height: 52px;
  margin-bottom: 10px;
  border-radius: 10px;
}

.sk-list-row.tall {
  height: 64px;
}

.sk-tree-row {
  height: 36px;
  margin-bottom: 8px;
  border-radius: 6px;
}

.sk-tree-row:nth-child(odd) { width: 92%; }
.sk-tree-row:nth-child(even) { width: 78%; margin-left: 12px; }

.sk-block {
  height: 88px;
  margin-bottom: 12px;
  border-radius: var(--radius-lg);
}

.sk-block.large {
  height: 140px;
}

.sk-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.sk-grid-item {
  height: 168px;
  border-radius: 10px;
}

.sk-discover-grid {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 12px;
  margin-bottom: 18px;
}

.sk-discover-cover {
  aspect-ratio: 1;
  border-radius: 10px;
  background: linear-gradient(
    90deg,
    var(--bg-elevated) 0%,
    color-mix(in srgb, var(--bg-elevated) 70%, var(--text-muted)) 50%,
    var(--bg-elevated) 100%
  );
  background-size: 200% 100%;
  animation: sk-shimmer 1.2s ease-in-out infinite;
}

.sk-card-h.tall {
  height: 160px;
  flex-basis: 140px;
}

@media (max-width: 960px) {
  .sk-discover-grid { grid-template-columns: repeat(4, minmax(0, 1fr)); }
}
@media (max-width: 720px) {
  .sk-discover-grid { grid-template-columns: repeat(3, minmax(0, 1fr)); }
}
@media (max-width: 480px) {
  .sk-discover-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
}

@keyframes sk-shimmer {
  0% { background-position: 100% 0; }
  100% { background-position: -100% 0; }
}
</style>
