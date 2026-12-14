import type { DragDropEvent } from '@tauri-apps/api/webview'
import type { WebFileHost, WebNativeFile } from './webToolNativeFiles'
import { ensureWebFileActive, WebFileError, type WebFileStatus } from './webToolFiles'

type Target = { extensions: string[]; multiple: boolean }
type Batch = { token: string; paths: string[]; timer: ReturnType<typeof setTimeout> }
type Delivery = { files: WebNativeFile[]; timer: ReturnType<typeof setTimeout> }

export function createWebToolDropHost(options: {
  frame: HTMLIFrameElement; run: string; files?: WebFileHost; enabled: boolean
  ready: () => boolean; blocked: () => boolean
  send: (message: Record<string, unknown>) => void
  status: (status: WebFileStatus) => void
}) {
  const targets = new Map<string, Target>()
  const deliveries = new Map<string, Delivery>()
  const enabled = options.enabled && !!options.files?.openDropped
  let closed = false, claiming = false
  let paths: string[] = []
  let batch: Batch | null = null
  const clearBatch = () => { if (batch) clearTimeout(batch.timer); batch = null }
  async function closeFiles(files: WebNativeFile[]) {
    for (const file of files) await options.files?.request(options.run, 'close', { fileId:file.id }, new AbortController().signal, () => {}).catch(() => {})
  }
  function release(token: string) {
    const delivery = deliveries.get(token)
    if (!delivery) return
    clearTimeout(delivery.timer)
    deliveries.delete(token)
    void closeFiles(delivery.files)
  }
  function leave() { options.send({ type:'fileDrag', phase:'leave' }) }
  function point(position: { x: number; y: number }) {
    const { frame } = options
    const scale = window.devicePixelRatio || 1
    const x = position.x / scale, y = position.y / scale
    const rect = frame.getBoundingClientRect()
    if (!Number.isFinite(x) || !Number.isFinite(y) || rect.width <= 0 || rect.height <= 0
      || frame.closest('[inert],[hidden]') || document.elementFromPoint(x,y) !== frame) return null
    return { x:(x-rect.left)*frame.clientWidth/rect.width, y:(y-rect.top)*frame.clientHeight/rect.height }
  }
  return {
    enabled,
    drag(event: DragDropEvent): boolean {
      if (!enabled || closed) return false
      // Leaving after a completed drop must not revoke its asynchronous claim.
      if (event.type === 'leave') { paths = []; leave(); return true }
      if (!options.ready() || options.blocked() || !targets.size) { leave(); return false }
      const position = point(event.position)
      if (!position) { leave(); if (event.type === 'drop') clearBatch(); return false }
      if (event.type === 'enter' || event.type === 'drop') paths = [...event.paths]
      const names = paths.slice(0,65).map(path => path.split(/[\\/]/).pop() ?? '')
      if (event.type === 'drop') {
        clearBatch()
        if (!paths.length) { leave(); return true }
        const token = crypto.randomUUID()
        batch = { token, paths:[...paths], timer:setTimeout(() => { if (batch?.token === token) clearBatch() }, 5000) }
        options.send({ type:'fileDrag', phase:'drop', dropId:token, ...position, names, count:paths.length })
        paths = []
      } else options.send({ type:'fileDrag', phase:event.type, ...position, names, count:paths.length })
      return true
    },
    message(data: Record<string, unknown>) {
      if (!enabled || closed) return
      if (data.type === 'fileDropTarget' && typeof data.targetId === 'string' && /^drop-\d{1,12}$/.test(data.targetId)) {
        if (data.remove === true) { targets.delete(data.targetId); return }
        if (targets.size >= 32 && !targets.has(data.targetId)) return
        if (!Array.isArray(data.extensions) || data.extensions.length > 12 || typeof data.multiple !== 'boolean'
          || !data.extensions.every(value => typeof value === 'string' && /^[a-z0-9]{1,10}$/.test(value))) return
        targets.set(data.targetId, { extensions:[...data.extensions] as string[], multiple:data.multiple })
      } else if (data.type === 'fileDropRelease' && typeof data.dropId === 'string') {
        if (batch?.token === data.dropId) clearBatch()
        release(data.dropId)
      } else if (data.type === 'fileDropReceived' && typeof data.dropId === 'string') {
        const delivery = deliveries.get(data.dropId)
        if (delivery) { clearTimeout(delivery.timer); deliveries.delete(data.dropId) }
      } else if (data.type === 'fileDropError' && typeof data.message === 'string') {
        options.status({ busy:false, code:'FILE_DROP_FAILED', message:data.message.slice(0,300) })
      }
    },
    async accept(data: Record<string, unknown>, signal: AbortSignal) {
      if (!enabled || closed || !options.ready() || options.blocked()) throw new WebFileError('FILE_UNAVAILABLE','当前无法接收拖入文件。')
      const target = typeof data.targetId === 'string' ? targets.get(data.targetId) : undefined
      if (!target || !batch || batch.token !== data.dropId) throw new WebFileError('FILE_SCOPE','拖入文件已失效，请重新拖入。')
      const selected = batch.paths
      const token = batch.token
      clearBatch() // A physical drop authorizes exactly one claim, never arbitrary paths.
      if (claiming || deliveries.size >= 4) throw new WebFileError('FILE_BUSY','正在接收拖入文件，请稍候。')
      if (selected.length > (target.multiple ? 64 : 1)) throw new WebFileError('FILE_COUNT_LIMIT', target.multiple ? '一次最多拖入 64 个文件。' : '此区域一次只接收一个文件。')
      if (target.extensions.length && selected.some(path => !target.extensions.includes(path.split(/[\\/]/).pop()?.match(/\.([^.]+)$/)?.[1]?.toLowerCase() ?? ''))) {
        throw new WebFileError('FILE_TYPES_INVALID','拖入文件包含不支持的格式。')
      }
      claiming = true
      let files: WebNativeFile[] = []
      try {
        ensureWebFileActive(signal)
        files = await options.files!.openDropped!(options.run, selected, signal)
        ensureWebFileActive(signal)
        if (closed || !targets.has(data.targetId as string)) throw new WebFileError('FILE_CANCELED','拖放接收区域已关闭。')
        deliveries.set(token, { files, timer:setTimeout(() => release(token), 10000) })
        return { dropId:token, files }
      } catch (error) { await closeFiles(files); throw error }
      finally { claiming = false }
    },
    dispose() {
      closed = true
      clearBatch()
      paths = []
      targets.clear()
      for (const token of deliveries.keys()) release(token)
    },
  }
}
