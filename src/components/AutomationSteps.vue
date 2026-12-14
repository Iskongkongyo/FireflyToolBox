<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import AppIcon from './AppIcon.vue'
import type { ToolDescriptor, ToolStep } from '../services/toolbox'

const props = defineProps<{ steps: ToolStep[]; tools: ToolDescriptor[]; recent: string[] }>()
const emit = defineEmits<{ change: [steps: ToolStep[]]; add: [] }>()
const dialog = ref<HTMLDialogElement | null>(null)
const pickerInput = ref<HTMLInputElement | null>(null)
const picking = ref<number | null>(null)
const menu = ref<number | null>(null)
const query = ref('')
const filter = ref('')
const group = ref('')
const dragging = ref<number | null>(null)
const dropIndex = ref<number | null>(null)
let trigger: HTMLElement | null = null
const toolsById = computed(() => new Map(props.tools.map(tool => [tool.id, tool])))
const categories = computed(() => [...new Set(props.tools.map(tool => tool.category))])
const pickerTools = computed(() => {
  const terms = query.value.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const recent = new Map(props.recent.map((id, index) => [id, index]))
  return props.tools.filter(tool => {
    if (filter.value === 'recent' && !recent.has(tool.id)) return false
    if (filter.value === 'created' && tool.builtin) return false
    if (filter.value === 'group' && group.value && group.value !== tool.category) return false
    const text = [tool.name, tool.category, ...tool.tags, ...tool.aliases, ...tool.actions.map(action => action.label)].join(' ').toLocaleLowerCase()
    return terms.every(term => text.includes(term))
  }).sort((left, right) => filter.value === 'recent' ? recent.get(left.id)! - recent.get(right.id)! : 0)
})
const pickerSections = computed(() => {
  const tools = pickerTools.value
  if (filter.value || query.value.trim()) return [{ label: '', tools }]
  const recent = props.recent.flatMap(id => toolsById.value.get(id) ?? [])
  const recentIds = new Set(recent.map(tool => tool.id))
  const groups = new Map<string, ToolDescriptor[]>()
  for (const tool of tools) {
    if (recentIds.has(tool.id)) continue
    const items = groups.get(tool.category) ?? []
    items.push(tool)
    groups.set(tool.category, items)
  }
  const sections = [...groups].map(([label, tools]) => ({ label, tools }))
  if (recent.length) sections.unshift({ label: '最近使用', tools: recent })
  return sections
})
const stepRows = computed(() => props.steps.map(step => ({ step, tool: toolsById.value.get(step.tool_id) })))

function openPicker(index: number, event: MouseEvent) {
  trigger = event.currentTarget as HTMLElement
  picking.value = index
  query.value = ''
  filter.value = ''
  group.value = ''
  dialog.value?.showModal()
  if (document.documentElement.dataset.appLayout !== 'mobile') void nextTick(() => pickerInput.value?.focus())
}

function closePicker() {
  dialog.value?.close()
  picking.value = null
  trigger?.focus({ preventScroll: true })
  trigger = null
}

function handleBack() {
  if (dialog.value?.open) { closePicker(); return true }
  if (menu.value !== null) { menu.value = null; return true }
  return false
}
defineExpose({ handleBack })

function choose(tool: ToolDescriptor) {
  if (picking.value === null) return
  const steps = [...props.steps]
  steps[picking.value] = { tool_id: tool.id, action: tool.actions[0]?.id ?? '' }
  emit('change', steps)
  closePicker()
}

function setAction(index: number, action: string) {
  emit('change', props.steps.map((step, position) => position === index ? { ...step, action } : step))
}

function onActionKey(event: KeyboardEvent, index: number, tool: ToolDescriptor) {
  const offset = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
  if (!offset) return
  const buttons = Array.from((event.currentTarget as HTMLElement).querySelectorAll('button'))
  const focused = buttons.indexOf(event.target as HTMLButtonElement)
  if (focused < 0) return
  event.preventDefault()
  const next = (focused + offset + buttons.length) % buttons.length
  const action = tool.actions[next]
  if (!action) return
  setAction(index, action.id)
  buttons[next]?.focus()
}

function onPickerKey(event: KeyboardEvent) {
  const options = Array.from(dialog.value?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? [])
  if (!options.length) return
  const current = options.indexOf(event.target as HTMLButtonElement)
  const next = event.key === 'ArrowDown' ? Math.min(current + 1, options.length - 1)
    : event.key === 'ArrowUp' ? Math.max(0, current - 1)
    : current >= 0 && event.key === 'Home' ? 0
    : current >= 0 && event.key === 'End' ? options.length - 1 : -1
  if (next < 0) return
  event.preventDefault()
  options[next]?.focus()
}

function move(from: number, to: number) {
  if (to < 0 || to >= props.steps.length || from === to) return
  const steps = [...props.steps]
  const [step] = steps.splice(from, 1)
  if (!step) return
  steps.splice(to, 0, step)
  menu.value = null
  emit('change', steps)
  void nextTick(() => document.getElementById(`automation-tool-${to}`)?.focus({ preventScroll: true }))
}

function editStep(index: number, duplicate: boolean) {
  const steps = [...props.steps]
  const step = steps[index]
  if (!step || (duplicate ? steps.length >= 8 : steps.length <= 1)) return
  if (duplicate) steps.splice(index + 1, 0, { ...step })
  else steps.splice(index, 1)
  menu.value = null
  emit('change', steps)
  const destination = duplicate ? index + 1 : Math.min(index, steps.length - 1)
  void nextTick(() => document.getElementById(`automation-tool-${destination}`)?.focus({ preventScroll: true }))
}

function startDrag(event: DragEvent, index: number) {
  dragging.value = index
  event.dataTransfer?.setData('application/x-firefly-step', String(index))
  if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move'
}
function dragOver(event: DragEvent, index: number) {
  if (dragging.value === null) return
  event.preventDefault()
  dropIndex.value = index
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'move'
}
function clearDrag() { dragging.value = null; dropIndex.value = null }
function drop(event: DragEvent, index: number) {
  if (dragging.value === null) return
  event.preventDefault()
  move(dragging.value, index)
  clearDrag()
}
</script>

<template>
  <section class="module-panel automation-flow" aria-labelledby="automation-flow-title" @keydown.esc.stop="handleBack">
    <div class="workspace-heading">
      <div class="automation-flow-heading"><span class="workspace-glyph"><AppIcon name="automation" /></span><div><h2 id="automation-flow-title">处理流程</h2><p>上一步的结果会传给下一步。</p></div></div>
      <span class="workspace-badge">{{ steps.length }} / 8 步</span>
    </div>
    <div class="automation-timeline">
      <div class="automation-anchor"><span aria-hidden="true">T</span><strong>输入文本</strong><small>运行时输入或粘贴，仅用于本次运行</small></div>
      <div v-for="({ step, tool }, index) in stepRows" :key="index" class="automation-node" :class="{ 'automation-drop-target': dropIndex === index && dragging !== index }" @dragover="dragOver($event, index)" @drop="drop($event, index)">
        <span class="automation-node-number" aria-hidden="true">{{ index + 1 }}</span>
        <div class="custom-step">
          <span v-if="steps.length > 1" class="automation-drag" draggable="true" title="拖动排序" aria-hidden="true" @dragstart="startDrag($event, index)" @dragend="clearDrag">⠿</span>
          <span class="workspace-glyph"><img v-if="tool?.icon_data" :src="tool.icon_data" alt="" /><AppIcon v-else :name="tool?.icon ? `module-${tool.icon}` : 'module-text'" /></span>
          <button :id="`automation-tool-${index}`" class="automation-tool-trigger" type="button" :aria-label="`第 ${index + 1} 步工具`" :aria-describedby="`automation-tool-copy-${index}`" aria-haspopup="dialog" @click="openPicker(index, $event)">
            <span :id="`automation-tool-copy-${index}`" class="automation-tool-copy">
              <strong>{{ tool?.name || step.tool_id || '选择文本工具' }}</strong>
              <small v-if="tool">{{ tool.category }}</small>
            </span>
            <AppIcon name="chevron-down" />
          </button>
          <div v-if="tool && tool.actions.length <= 3" class="workspace-segments automation-segments" role="group" :aria-label="`第 ${index + 1} 步操作`" @keydown="onActionKey($event, index, tool)">
            <button v-for="action in tool.actions" :key="action.id" type="button" :aria-pressed="step.action === action.id" @click="setAction(index, action.id)">{{ action.label }}</button>
          </div>
          <select v-else-if="tool" :value="step.action" :aria-label="`第 ${index + 1} 步操作`" @change="setAction(index, ($event.target as HTMLSelectElement).value)">
            <option v-for="action in tool.actions" :key="action.id" :value="action.id">{{ action.label }}</option>
          </select>
          <div class="automation-more">
            <button class="workspace-quiet-icon" type="button" :aria-label="`第 ${index + 1} 步更多操作`" :aria-expanded="menu === index" @click="menu = menu === index ? null : index"><AppIcon name="more-horizontal" /></button>
            <div v-if="menu === index" class="workspace-menu" @focusout="event => { if (!(event.currentTarget as HTMLElement).parentElement?.contains(event.relatedTarget as Node)) menu = null }">
              <button type="button" :disabled="index === 0" :aria-label="`上移第 ${index + 1} 步`" @click="move(index, index - 1)">上移</button>
              <button type="button" :disabled="index === steps.length - 1" :aria-label="`下移第 ${index + 1} 步`" @click="move(index, index + 1)">下移</button>
              <button type="button" :disabled="steps.length >= 8" @click="editStep(index, true)">复制步骤</button>
              <button class="delete-action" type="button" :disabled="steps.length === 1" :aria-label="`删除第 ${index + 1} 步`" @click="editStep(index, false)">删除步骤</button>
            </div>
          </div>
        </div>
      </div>
      <button class="automation-add workspace-icon-button" type="button" aria-label="添加步骤" :disabled="steps.length >= 8 || !tools.length" @click="$emit('add')"><AppIcon name="plus" /><strong>添加步骤</strong><small>{{ steps.length < 8 ? `还可添加 ${8 - steps.length} 步` : '已达 8 步上限' }}</small></button>
      <div class="automation-anchor"><span aria-hidden="true">↓</span><strong>输出结果</strong><small>可复制或交给其他工具</small></div>
    </div>
    <p class="automation-flow-help">仅列出可串联的文本工具。拖动手柄或打开更多操作可调整顺序。</p>
    <Teleport to="body">
      <dialog ref="dialog" class="workspace-sheet" aria-labelledby="automation-picker-title" @cancel.prevent="closePicker" @click.self="closePicker">
        <div v-if="picking !== null" class="workspace-sheet-body">
          <div class="workspace-heading"><div><h2 id="automation-picker-title">选择第 {{ picking + 1 }} 步工具</h2><p>可搜索工具名称、分组或操作。</p></div><button class="workspace-quiet-icon" type="button" autofocus aria-label="关闭工具选择" @click="closePicker"><AppIcon name="close" /></button></div>
          <label class="automation-picker-search"><AppIcon name="module-search" /><input ref="pickerInput" v-model="query" type="search" aria-label="搜索步骤工具" placeholder="搜索工具名称或操作…" @keydown.down="onPickerKey" /></label>
          <div class="workspace-chips" role="group" aria-label="筛选步骤工具">
            <button v-for="item in [{ id: '', label: '全部' }, { id: 'recent', label: '最近使用' }, { id: 'group', label: '分组' }, { id: 'created', label: '我创建的' }]" :key="item.id" class="workspace-chip" type="button" :aria-pressed="filter === item.id" @click="filter = item.id">{{ item.label }}</button>
          </div>
          <select v-if="filter === 'group'" v-model="group" aria-label="步骤工具分组"><option value="">全部分组</option><option v-for="category in categories" :key="category">{{ category }}</option></select>
          <div class="automation-picker-list" role="listbox" :aria-label="`第 ${picking + 1} 步工具`" @keydown="onPickerKey">
            <template v-for="section in pickerSections" :key="section.label">
            <div v-if="section.label" class="picker-group-label" role="presentation">{{ section.label }}</div>
            <button v-for="tool in section.tools" :key="tool.id" type="button" role="option" :aria-label="tool.name" :aria-selected="steps[picking]?.tool_id === tool.id" @click="choose(tool)">
              <span class="workspace-glyph"><img v-if="tool.icon_data" :src="tool.icon_data" alt="" /><AppIcon v-else :name="tool.icon ? `module-${tool.icon}` : 'module-text'" /></span>
              <span><strong>{{ tool.name }}</strong><small>{{ tool.actions.map(action => action.label).join(' · ') }}</small></span>
              <AppIcon v-if="steps[picking]?.tool_id === tool.id" name="check" />
            </button>
            </template>
            <p v-if="!pickerTools.length" class="muted">没有匹配的文本工具。</p>
          </div>
        </div>
      </dialog>
    </Teleport>
  </section>
</template>
