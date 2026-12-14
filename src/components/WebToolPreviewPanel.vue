<script setup lang="ts">
import AppIcon from './AppIcon.vue'

defineProps<{ open: boolean; disabled: boolean }>()
defineEmits<{ preview: []; fullscreen: []; close: [] }>()
</script>

<template>
  <section class="module-studio-preview studio-web-preview" aria-label="网页预览">
    <div class="module-studio-preview-heading">
      <h3>网页预览</h3>
      <button v-if="open" class="text-button studio-web-preview-close" type="button" @click="$emit('close')">关闭预览</button>
      <span v-else class="workspace-badge">仅用于预览</span>
    </div>
    <div class="studio-web-preview-actions">
      <button class="workspace-soft-button workspace-icon-button" type="button" :disabled="disabled" @click="$emit('preview')"><AppIcon :name="open ? 'sync' : 'play'" />{{ open ? '刷新预览' : '窗口预览' }}</button>
      <button class="secondary-button workspace-icon-button" type="button" :disabled="disabled" @click="$emit('fullscreen')"><AppIcon name="expand" />全屏预览</button>
    </div>
    <slot />
  </section>
</template>
