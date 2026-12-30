<template>
  <div class="pod-header">
    <router-link to="/podcasts" class="brand">
      <span class="brand-mark" aria-hidden="true">
        <PodcastIcon :size="20" />
      </span>
      <span class="brand-copy">
        <span class="brand-cn">柠檬播客</span>
        <span class="brand-en">Lemon Podcast</span>
      </span>
    </router-link>

    <nav class="pod-pill-nav" aria-label="播客导航">
      <router-link to="/podcasts" class="pod-pill" exact-active-class="active">我的订阅</router-link>
      <router-link to="/podcasts/favorites" class="pod-pill" exact-active-class="active">我的收藏</router-link>
      <router-link
        v-if="pluginFlags.podcastPublicCatalog"
        to="/podcasts/catalog"
        class="pod-pill"
        exact-active-class="active"
      >公共目录</router-link>
    </nav>
  </div>
</template>

<script setup>
import PodcastIcon from './PodcastIcon.vue'
import { pluginFlags } from '../stores/plugins.js'
</script>

<style scoped>
.pod-header {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: 16px;
  min-width: 0;
  margin: 0 0 12px;
}
.brand {
  display: flex;
  align-items: center;
  gap: 12px;
  min-width: 0;
  flex-shrink: 0;
  color: inherit;
  text-decoration: none;
}
.brand-mark {
  width: 44px;
  height: 44px;
  border-radius: 16px;
  display: grid;
  place-items: center;
  color: #f5ead8;
  border: 1px solid #4e4133;
  background: linear-gradient(145deg, #514334, #30281f);
  box-shadow: 0 10px 20px -12px rgba(63, 51, 39, 0.8), inset 0 1px 0 rgba(255, 255, 255, 0.2);
}
.brand-cn {
  display: block;
  font-size: 19px;
  font-weight: 700;
  letter-spacing: 0.12em;
  line-height: 1.1;
  color: var(--text);
}
.brand-en {
  display: block;
  margin-top: 2px;
  font-size: 8px;
  font-weight: 600;
  letter-spacing: 0.3em;
  text-transform: uppercase;
  color: var(--text-muted);
}
.pod-pill-nav {
  display: flex;
  align-items: center;
  gap: 4px;
  width: auto;
  padding: 6px;
  border-radius: 999px;
  border: 1px solid var(--border);
  background: color-mix(in srgb, var(--bg-sidebar) 82%, transparent);
  box-shadow: 0 8px 24px -18px rgba(66, 49, 32, 0.55);
}
.pod-pill {
  border: 0;
  border-radius: 999px;
  padding: 8px 16px;
  text-align: center;
  text-decoration: none;
  white-space: nowrap;
  font-size: 13px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--text-muted);
  background: transparent;
  cursor: pointer;
  transition: background 0.18s ease, color 0.18s ease, box-shadow 0.18s ease;
}
.pod-pill:hover {
  background: color-mix(in srgb, var(--bg-elevated) 80%, transparent);
  color: var(--text);
}
.pod-pill.active {
  background: #3e3429;
  color: #f8f0e3;
  box-shadow: 0 4px 12px rgba(62, 52, 41, 0.24);
}
html[data-theme="dark"] .pod-pill-nav {
  border-color: rgba(216, 201, 180, 0.16);
  background: rgba(22, 18, 14, 0.72);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.04),
    0 10px 28px -18px rgba(0, 0, 0, 0.7);
}
html[data-theme="dark"] .pod-pill {
  color: rgba(201, 191, 173, 0.55);
}
html[data-theme="dark"] .pod-pill:hover {
  background: rgba(74, 63, 50, 0.55);
  color: #f3ebdc;
}
html[data-theme="dark"] .pod-pill.active {
  background: linear-gradient(180deg, #c46742 0%, #a94e31 100%);
  color: #fff7e9;
  box-shadow:
    0 4px 14px -4px rgba(169, 78, 49, 0.72),
    inset 0 1px 0 rgba(255, 255, 255, 0.22);
}

@media (max-width: 768px) {
  .pod-header {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 8px;
    margin-bottom: 10px;
  }
  .brand-mark {
    width: 36px;
    height: 36px;
    border-radius: 12px;
  }
  .brand-cn {
    font-size: 16px;
    letter-spacing: 0.06em;
  }
  .pod-pill-nav {
    width: 100%;
    padding: 4px;
  }
  .pod-pill {
    flex: 1;
    min-height: 40px;
    padding: 8px 4px;
    font-size: 14px;
    letter-spacing: 0;
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }
}
</style>
