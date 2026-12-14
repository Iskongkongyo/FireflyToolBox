<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import AppIcon from './AppIcon.vue'
import { toolbox, type ToolDescriptor, type ToolStep } from '../services/toolbox'

const props = defineProps<{ steps: ToolStep[]; tools: ToolDescriptor[]; defaultOpen: boolean }>()
const input = ref('')
const output = ref('')
const report = ref<{ name: string; time: number; output: string }[]>([])
const error = ref('')
const busy = ref(false)
const expanded = ref(props.defaultOpen)
let generation = 0
let request: string | undefined

function reset() {
  generation++
  if (request) void toolbox.cancelModuleRun(request).catch(() => {})
  request = undefined
  busy.value = false
  output.value = ''
  report.value = []
  error.value = ''
}

async function run() {
  reset()
  const current = generation
  busy.value = true
  let value = input.value
  try {
    for (const step of props.steps) {
      const tool = props.tools.find(item => item.id === step.tool_id)
      const action = tool?.actions.find(item => item.id === step.action)
      if (!tool || !action) throw new Error('处理步骤缺少可用工具或操作。')
      const start = performance.now()
      request = crypto.randomUUID()
      value = await toolbox.runTool(tool.id, action.id, value, false, request)
      if (current !== generation) return
      report.value.push({ name: tool.name, time: Math.round(performance.now() - start), output: value })
    }
    output.value = value
  } catch (cause) {
    if (current === generation) error.value = typeof cause === 'object' && cause && 'message' in cause ? String(cause.message) : String(cause)
  } finally {
    if (current === generation) { request = undefined; busy.value = false }
  }
}

watch([() => props.steps, input], reset)
watch(() => props.defaultOpen, value => { expanded.value = value })
onBeforeUnmount(reset)
</script>

<template>
  <details class="module-panel workspace-disclosure automation-trial" :open="expanded" @toggle="expanded = ($event.currentTarget as HTMLDetailsElement).open">
    <summary><span class="workspace-glyph"><AppIcon name="play" /></span><strong>试运行流程</strong><small>不保存输入与结果</small></summary>
    <label>测试输入<textarea v-model="input" rows="3" spellcheck="false" @keydown.ctrl.enter.prevent="run"></textarea></label>
    <div class="automation-trial-actions">
      <button class="workspace-soft-button workspace-icon-button" type="button" :disabled="busy || !steps.length" @click="run"><AppIcon name="play" />{{ busy ? '试运行中…' : '试运行' }}</button>
      <button v-if="busy" class="text-button" type="button" @click="reset">停止</button>
    </div>
    <p v-if="error" class="error-text" role="alert">{{ error }}</p>
    <details v-for="(item, index) in report" :key="index" class="automation-trial-step">
      <summary><span><AppIcon name="check" /></span><strong>{{ index + 1 }} · {{ item.name }}</strong><small>{{ item.time }} ms</small></summary>
      <pre>{{ item.output }}</pre>
    </details>
    <label v-if="!busy && !error && report.length">输出结果<textarea :value="output" rows="3" readonly></textarea></label>
  </details>
</template>
