<script setup lang="ts">
import { computed } from 'vue'
import AppIcon from './AppIcon.vue'
import { MAX_DETECTION_BYTES } from '../services/detection'
import type { DetectionAction, DetectionResult, ToolDescriptor } from '../services/toolbox'

const props = defineProps<{ value: string; tools: ToolDescriptor[]; results: DetectionResult[]; message: string; error: boolean; detecting: boolean; selecting: boolean; pasting: boolean; fromClipboard: boolean }>()
const emit = defineEmits<{ input: [value: string]; detect: []; clear: []; paste: []; select: [result: DetectionResult, action: DetectionAction] }>()
const bytes = computed(() => new TextEncoder().encode(props.value).byteLength)
const sizeLabel = computed(() => bytes.value < 1024 ? `${bytes.value} B` : `${(bytes.value / 1024).toFixed(1)} KiB`)
const actionCount = computed(() => props.results.reduce((count, result) => count + result.actions.length, 0))
const toolsById = computed(() => new Map(props.tools.map(tool => [tool.id, tool])))
const resultIcons: Record<string, string> = {
  json: 'module-code', jwt: 'module-lock', uuid: 'module-hash', unix_timestamp: 'module-clock',
  base64: 'module-text', url_encoding: 'module-link', url_encoded: 'module-link',
}
const icon = (type: string) => resultIcons[type] ?? 'detect'

const cards = computed(() => [...props.results].sort((left, right) => right.confidence - left.confidence).map((result, index) => {
  const groups = new Map<string, DetectionAction[]>()
  for (const action of result.actions) {
    const actions = groups.get(action.tool_id) ?? []
    actions.push(action)
    groups.set(action.tool_id, actions)
  }
  return { result, detail: summary(result.type_id), best: index === 0 && result.confidence >= .8, groups: [...groups].map(([id, actions]) => ({ id, actions, tool: toolsById.value.get(id) })) }
}))

function summary(type: string) {
  const value = props.value.trim()
  if (type === 'json') {
    try {
      const parsed: unknown = JSON.parse(value)
      const shape = Array.isArray(parsed) ? `数组 · ${parsed.length} 项`
        : parsed !== null && typeof parsed === 'object' ? `对象 · ${Object.keys(parsed).length} 个字段` : 'JSON 值'
      return `${shape} · ${value.includes('\n') ? '多行' : '单行'}`
    } catch { return '' }
  }
  if (type === 'jwt') {
    const [header, payload] = value.split('.')
    try {
      const decode = (part: string) => JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')))
      const alg = decode(header!).alg
      const seconds = decode(payload!).iat
      const date = typeof seconds === 'number' ? new Date(seconds * 1000) : null
      return [typeof alg === 'string' && alg, '3 段', date && Number.isFinite(date.valueOf()) && `签发于 ${date.toLocaleString()}`].filter(Boolean).join(' · ')
    } catch { return '3 段' }
  }
  if (type === 'base64') return '字符符合 Base64 格式'
  if (type === 'uuid') return '8–4–4–4–12 格式'
  if (type === 'unix_timestamp') return value.length === 13 ? '毫秒级时间戳' : '秒级时间戳'
  if (type === 'url_encoding' || type === 'url_encoded') return '包含百分号编码'
  return ''
}
</script>

<template>
  <section class="content-section first-section detection-page" aria-label="智能识别">
    <form id="detection-form" class="detection-grid" @submit.prevent="$emit('detect')">
      <div class="module-panel detection-input-card">
        <div class="detection-card-heading">
          <label for="detect-input">待识别内容</label>
          <span v-if="fromClipboard" class="workspace-badge">来自剪贴板</span>
          <button class="text-button workspace-icon-button detection-paste-inline" type="button" aria-label="粘贴并识别" :disabled="pasting || selecting" @click="$emit('paste')"><AppIcon name="clipboard" />{{ pasting ? '正在读取…' : '粘贴' }}</button>
          <button class="text-button workspace-icon-button" type="button" :disabled="!value && !detecting && !pasting" @click="$emit('clear')"><AppIcon name="close" />清空</button>
        </div>
        <textarea id="detect-input" :value="value" rows="6" spellcheck="false" placeholder="粘贴 JSON、JWT、UUID、时间戳、Base64 或 URL 编码…" aria-describedby="detect-input-help" @input="$emit('input', ($event.target as HTMLTextAreaElement).value)"></textarea>
        <div id="detect-input-help" class="detection-input-info">
          <div class="detection-capacity" :class="{ 'error-text': bytes >= MAX_DETECTION_BYTES * .9 }">
            <span class="detection-meter" role="progressbar" :aria-valuenow="Math.min(bytes, MAX_DETECTION_BYTES)" :aria-valuemax="MAX_DETECTION_BYTES" :aria-valuetext="sizeLabel + ' / 1 MiB'" aria-label="输入容量"><i :style="{ width: Math.min(100, Math.max(bytes ? 4 : 0, bytes / MAX_DETECTION_BYTES * 100)) + '%' }"></i></span>
            <span>{{ sizeLabel }} / 1 MiB</span>
          </div>
          <button :class="['workspace-icon-button', 'detection-submit-inline', value ? 'primary-button' : 'secondary-button']" type="submit" :disabled="!value.trim() || detecting || selecting || pasting"><AppIcon name="detect" />{{ detecting ? '识别中…' : results.length ? '重新识别' : '识别内容' }}</button>
        </div>
      </div>
      <section class="module-panel detection-results" aria-labelledby="detection-results-title" :aria-busy="detecting || selecting || pasting">
        <div class="detection-card-heading"><h2 id="detection-results-title" tabindex="-1">识别结果</h2><span v-if="actionCount" class="detection-count">{{ results.length }} 种格式 · {{ actionCount }} 项操作</span></div>
        <div class="detection-results-content">
          <p v-if="message && (error || !results.length)" class="detection-message" :class="{ 'error-text': error }" :role="error ? 'alert' : 'status'">{{ message }}</p>
          <div v-if="detecting || pasting" class="detection-empty" role="status"><AppIcon name="detect" /><strong>{{ pasting ? '正在读取剪贴板' : '正在匹配可用工具' }}</strong></div>
          <template v-else-if="cards.length">
            <article v-for="{ result, detail, best, groups } in cards" :key="result.type_id" class="detection-result-card" :class="{ 'detection-best': best }" :data-type-id="result.type_id">
              <div class="detection-result-heading">
                <span class="detection-result-icon"><AppIcon :name="icon(result.type_id)" /></span>
                <div><h3>{{ result.label }} <span v-if="best" class="workspace-badge detection-best-badge"><AppIcon name="spark" />最佳匹配</span></h3><p v-if="detail">{{ detail }}</p></div>
                <span class="workspace-badge" :class="result.confidence >= .8 ? 'detection-high-badge' : 'detection-outline-badge'">{{ result.confidence >= .8 ? '匹配度高' : '可能匹配' }}</span>
              </div>
              <div v-for="({ id, actions, tool }, index) in groups" :key="id" class="detection-tool-group">
                <span class="workspace-glyph detection-tool-glyph"><img v-if="tool?.icon_data" :src="tool.icon_data" alt="" /><AppIcon v-else :name="tool?.icon ? 'module-' + tool.icon : icon(result.type_id)" /></span>
                <div class="detection-tool-copy"><strong>{{ tool?.name ?? actions[0]?.label.split(' · ')[0] ?? id }}</strong><small v-if="tool?.description">{{ tool.description }}</small></div>
                <div class="detection-tool-actions">
                  <button v-for="(action, actionIndex) in actions" :key="action.id" class="result-action detection-action" :class="best && index === 0 && actionIndex === 0 ? 'primary-button' : 'secondary-button'" :aria-label="action.label" :data-tool-id="action.tool_id" :data-action-id="action.id" type="button" :disabled="detecting || selecting" @click="$emit('select', result, action)">{{ tool?.actions.find(item => item.id === action.id)?.label ?? action.label.split(' · ').at(-1) }}</button>
                </div>
              </div>
            </article>
            <p class="detection-results-hint">选择操作会带入完整原文，由你确认运行。</p>
          </template>
          <div v-else class="detection-empty"><AppIcon name="detect" /><strong>{{ message ? '换一段内容试试' : value ? '准备好后，开始识别' : '先添加一段内容' }}</strong></div>
        </div>
      </section>
      <div class="workspace-action-bar detection-mobile-actions">
        <button class="workspace-icon-button" :class="value ? 'secondary-button' : 'primary-button'" type="button" aria-label="粘贴并识别" :disabled="pasting || selecting" @click="$emit('paste')"><AppIcon name="clipboard" />{{ pasting ? '正在读取…' : '粘贴' }}</button>
        <button class="workspace-icon-button" :class="value ? 'primary-button' : 'secondary-button'" type="submit" :disabled="!value.trim() || detecting || selecting || pasting"><AppIcon name="detect" />{{ detecting ? '识别中…' : results.length ? '重新识别' : '识别内容' }}</button>
      </div>
    </form>
  </section>
</template>
