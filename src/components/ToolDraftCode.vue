<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'

const props = defineProps<{ modelValue: string; path: string; expanded: boolean; mobile: boolean; active: boolean }>()
const emit = defineEmits<{ 'update:modelValue': [value: string]; expand: [value: boolean]; keyboard: [open: boolean] }>()
const editor = ref<HTMLTextAreaElement | null>(null)
const expandButton = ref<HTMLButtonElement | null>(null)
const dialog = ref<HTMLDialogElement | null>(null)
const line = ref(1)
const scroll = ref(0)
const syntax = ref('')
const syntaxError = ref(false)
const keyboardOffset = ref<number | null>(null)
const keyboardOpen = computed(() => props.active && props.mobile && keyboardOffset.value !== null)
const dockSymbols = computed(() => props.active && props.mobile && !props.expanded && !keyboardOpen.value)
let unfocusedHeight = window.visualViewport?.height ?? window.innerHeight
let fullLayoutHeight = window.innerHeight
const language = computed(() => props.path.endsWith('.html') ? 'HTML' : props.path.endsWith('.css') ? 'CSS' : 'JavaScript')
const info = computed(() => {
  const value = props.modelValue
  const bytes = new TextEncoder().encode(value).byteLength
  let lines = 1
  for (let index = value.indexOf('\n'); index >= 0; index = value.indexOf('\n', index + 1)) lines++
  return { bytes, lines, showLines: bytes <= 65536 && lines <= 1500 }
})
const size = computed(() => info.value.bytes < 1024 ? info.value.bytes + ' B'
  : (info.value.bytes / 1024).toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' KiB')
const symbols = [
  { label: 'Tab', value: '  ' }, { label: '{ }', value: '{}' }, { label: '( )', value: '()' },
  { label: '[ ]', value: '[]' }, { label: '=>', value: '=>' }, { label: "'", value: "'" },
  { label: String.fromCharCode(96), value: String.fromCharCode(96) }, { label: ';', value: ';' },
]

function syncLine() {
  const field = editor.value
  if (!field) return
  scroll.value = field.scrollTop
  if (!info.value.showLines) return
  const start = field.selectionStart
  let current = 1
  for (let index = field.value.indexOf('\n'); index >= 0 && index < start; index = field.value.indexOf('\n', index + 1)) current++
  line.value = current
}

function insert(value: string) {
  const field = editor.value
  if (!field) return
  const start = field.selectionStart
  const end = field.selectionEnd
  field.focus({ preventScroll: true })
  const paired = value === '{}' || value === '()' || value === '[]'
  const replacement = paired ? value[0] + field.value.slice(start, end) + value[1] : value
  field.setRangeText(replacement, start, end, 'end')
  if (paired) field.setSelectionRange(start + 1, end + 1)
  emit('update:modelValue', field.value)
  void nextTick(syncLine)
}

function updateKeyboard() {
  const viewport = window.visualViewport
  if (!viewport) return
  const focused = document.activeElement === editor.value
  const nativeInset = window.FireflyInsets?.keyboardBottom?.() ?? 0
  const viewportInset = unfocusedHeight - viewport.height
  if (!focused && nativeInset === 0 && viewportInset <= 100) {
    unfocusedHeight = viewport.height
    fullLayoutHeight = window.innerHeight
  }
  if (!focused || viewport.scale !== 1 || (nativeInset === 0 && viewportInset <= 100)) {
    keyboardOffset.value = null
    return
  }
  const layoutReduction = Math.max(0, fullLayoutHeight - window.innerHeight)
  keyboardOffset.value = Math.max(
    0,
    nativeInset - layoutReduction - viewport.offsetTop,
    window.innerHeight - viewport.height - viewport.offsetTop,
  )
}
watch(keyboardOpen, open => emit('keyboard', open))
onMounted(() => {
  window.addEventListener('firefly:insets', updateKeyboard)
  window.visualViewport?.addEventListener('resize', updateKeyboard)
  window.visualViewport?.addEventListener('scroll', updateKeyboard)
})
onBeforeUnmount(() => {
  emit('keyboard', false)
  window.removeEventListener('firefly:insets', updateKeyboard)
  window.visualViewport?.removeEventListener('resize', updateKeyboard)
  window.visualViewport?.removeEventListener('scroll', updateKeyboard)
})

watch(() => props.path, () => void nextTick(syncLine))
watch([() => props.modelValue, language], ([value, currentLanguage], _, onCleanup) => {
  syntax.value = ''
  syntaxError.value = false
  if (currentLanguage !== 'JavaScript' || !info.value.showLines || !value.trim()) return
  let current = true
  const timer = window.setTimeout(async () => {
    const parser = await import('acorn').catch(() => null)
    if (!current || !parser) return
    try {
      parser.parse(value, { ecmaVersion: 'latest', sourceType: 'module' })
      syntax.value = 'JavaScript 语法通过'
    } catch (error) {
      syntax.value = error instanceof Error ? '语法错误 · ' + error.message : 'JavaScript 语法错误'
      syntaxError.value = true
    }
  }, 220)
  onCleanup(() => { current = false; window.clearTimeout(timer) })
}, { immediate: true })
watch(() => props.expanded, async expanded => {
  if (expanded) dialog.value?.showModal()
  else dialog.value?.close()
  await nextTick()
  if (props.mobile) expandButton.value?.focus({ preventScroll: true })
  else editor.value?.focus({ preventScroll: true })
  syncLine()
})
</script>

<template>
  <Teleport to="body"><dialog id="studio-code-dialog" ref="dialog" class="studio-code-dialog" aria-label="全屏编辑源码" @cancel.prevent="$emit('expand', false)"></dialog></Teleport>
  <Teleport to="#studio-code-dialog" :disabled="!expanded">
    <section class="studio-code-surface" :class="{ 'studio-code-expanded': expanded }">
      <div class="studio-code-meta">
        <strong v-if="expanded">{{ path || '未命名文件' }}</strong>
        <slot v-else name="files" />
        <span class="studio-code-stats"><span class="studio-code-encoding">{{ language }} · UTF-8 · </span>{{ info.lines }} 行 · {{ size }}</span>
        <button ref="expandButton" class="workspace-quiet-icon" type="button" :aria-label="expanded ? '退出全屏编辑' : '全屏编辑'" @click="$emit('expand', !expanded)"><AppIcon :name="expanded ? 'close' : 'expand'" /></button>
      </div>
      <div class="studio-code-text" :class="{ 'studio-code-lined': info.showLines }">
        <div v-if="info.showLines" class="studio-code-gutter" aria-hidden="true"><div :style="{ transform: 'translateY(-' + scroll + 'px)' }"><span v-for="number in info.lines" :key="number" :class="{ current: number === line }">{{ number }}</span></div></div>
        <textarea id="tool-source-editor" ref="editor" :value="modelValue" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" wrap="off" rows="12" :aria-label="language + ' 源码'" :style="info.showLines ? { '--code-active-line': line - 1, '--code-scroll': scroll + 'px' } : undefined" @input="event => { $emit('update:modelValue', (event.target as HTMLTextAreaElement).value); syncLine() }" @scroll="syncLine" @click="syncLine" @keyup="syncLine" @select="syncLine" @focus="updateKeyboard" @blur="keyboardOffset = null"></textarea>
      </div>
      <Teleport to="body" :disabled="expanded || !keyboardOpen">
        <div :class="{ 'studio-code-keyboard': keyboardOpen }" :style="keyboardOpen ? { bottom: keyboardOffset + 'px' } : undefined">
          <Teleport to="#studio-docked-symbols" :disabled="!dockSymbols" defer>
          <div class="studio-code-symbols" role="group" aria-label="编程符号">
            <button v-for="symbol in symbols" :key="symbol.label" class="secondary-button" type="button" @pointerdown.prevent @click="insert(symbol.value)">{{ symbol.label }}</button>
          </div>
          </Teleport>
          <div v-show="keyboardOpen && !expanded" id="studio-ime-actions"></div>
        </div>
      </Teleport>
      <div class="studio-code-status">
        <p v-if="syntax" class="studio-code-syntax" :class="{ 'error-text': syntaxError }"><AppIcon :name="syntaxError ? 'close' : 'check'" />{{ syntax }}</p>
        <slot v-if="!expanded" name="help" />
      </div>
    </section>
  </Teleport>
</template>
