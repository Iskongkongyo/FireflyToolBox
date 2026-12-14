// Native PC drops use scoped file handles, not synthetic HTML5 File objects.
window.FireflyWebToolDrop = ({ id, send, signal, available, request, reader }) => {
  const targets = new Map()
  let sequence = 0, hovered = null, stopped = false
  const error = (code, message) => Object.assign(new Error(message), { code })
  const post = message => send({ id, ...message })
  function report(target, value) {
    if (stopped || signal.aborted || target?.signal?.aborted || value?.code === 'FILE_CANCELED') return
    try {
      if (target?.onError) { target.onError(value); return }
    } catch (failure) { value = failure }
    post({ type:'fileDropError', message:value?.message || String(value) })
  }
  function hover(target) {
    if (hovered === target) return
    const previous = hovered
    hovered = target
    if (previous?.onDrag) { try { previous.onDrag(false) } catch (value) { report(previous,value) } }
    if (target?.onDrag) { try { target.onDrag(true) } catch (value) { report(target,value) } }
  }
  function targetAt(x,y) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null
    const hit = document.elementFromPoint(x,y)
    let selected = null
    for (const target of targets.values()) {
      const element = target.element
      if (!element.isConnected || target.signal?.aborted || element.closest('[inert],[hidden],[aria-disabled="true"]') || element.matches(':disabled') || !element.contains(hit)) continue
      if (!selected || selected.element.contains(element)) selected = target
    }
    return selected
  }
  function validate(target, data) {
    if (!Number.isSafeInteger(data.count) || data.count < 1 || data.count > (target.multiple ? 64 : 1)) {
      throw error('FILE_COUNT_LIMIT', target.multiple ? '一次最多拖入 64 个文件。' : '此区域一次只接收一个文件。')
    }
    if (!Array.isArray(data.names) || data.names.length !== data.count || data.names.some(name => typeof name !== 'string'
      || target.extensions.length && !target.extensions.includes(name.match(/\.([^.]+)$/)?.[1]?.toLowerCase()))) {
      throw error('FILE_TYPES_INVALID','拖入文件包含不支持的格式。')
    }
  }
  async function receive(target, data) {
    const controller = new AbortController()
    target.pending.add(controller)
    const abort = () => controller.abort()
    target.signal?.addEventListener('abort',abort,{once:true})
    try {
      validate(target,data)
      const delivery = await request('acceptDrop',{ dropId:data.dropId, targetId:target.id },controller.signal)
      if (!targets.has(target.id) || controller.signal.aborted || stopped) {
        post({type:'fileDropRelease',dropId:data.dropId}); return
      }
      if (delivery?.dropId !== data.dropId || !Array.isArray(delivery.files)) throw error('FILE_DATA_INVALID','拖入文件数据无效。')
      const files = delivery.files.map(reader)
      post({type:'fileDropReceived',dropId:data.dropId})
      try { await target.handler(files) }
      catch (value) { for (const file of files) await file.close(); throw value }
    } catch (value) {
      post({type:'fileDropRelease',dropId:data.dropId})
      report(target,value)
    } finally {
      target.pending.delete(controller)
      target.signal?.removeEventListener('abort',abort)
    }
  }
  function onMessage(event) {
    const data = event.data
    if (!available || stopped || event.source !== parent || data?.id !== id || data.type !== 'fileDrag') return
    if (data.phase === 'leave') { hover(null); return }
    const target = targetAt(data.x,data.y)
    if (data.phase === 'drop') {
      hover(null)
      if (typeof data.dropId !== 'string') return
      if (!target) { post({type:'fileDropRelease',dropId:data.dropId}); return }
      void receive(target,data)
    } else {
      let valid = !!target
      if (target) { try { validate(target,data) } catch { valid = false } }
      hover(valid ? target : null)
    }
  }
  window.addEventListener('message',onMessage)
  function onDrop(element, handler, options = {}) {
    if (!(element instanceof HTMLElement) || typeof handler !== 'function') throw new TypeError('onDrop 需要接收区域元素和文件回调。')
    if (options.signal && !(options.signal instanceof AbortSignal)) throw new TypeError('signal 必须是 AbortSignal。')
    const extensions = options.extensions ?? []
    if (!Array.isArray(extensions) || extensions.length > 12 || !extensions.every(value => typeof value === 'string' && /^[a-z0-9]{1,10}$/.test(value))) throw error('FILE_TYPES_INVALID','文件类型无效。')
    if (options.multiple !== undefined && typeof options.multiple !== 'boolean'
      || options.onDrag !== undefined && typeof options.onDrag !== 'function'
      || options.onError !== undefined && typeof options.onError !== 'function') throw new TypeError('拖放选项无效。')
    if (!available || stopped || signal.aborted || options.signal?.aborted) return () => {}
    if (targets.size >= 32) throw error('FILE_BUSY','一个工具最多注册 32 个拖放区域。')
    const target = { id:`drop-${++sequence}`, element, handler, extensions:[...extensions], multiple:options.multiple === true,
      onDrag:options.onDrag, onError:options.onError, signal:options.signal, pending:new Set() }
    targets.set(target.id,target)
    post({type:'fileDropTarget',targetId:target.id,extensions:target.extensions,multiple:target.multiple})
    const unsubscribe = () => {
      if (!targets.delete(target.id)) return
      if (hovered === target) hover(null)
      for (const controller of target.pending) controller.abort()
      target.signal?.removeEventListener('abort',unsubscribe)
      post({type:'fileDropTarget',targetId:target.id,remove:true})
    }
    target.signal?.addEventListener('abort',unsubscribe,{once:true})
    target.unsubscribe = unsubscribe
    return unsubscribe
  }
  function dispose() {
    if (stopped) return
    stopped = true
    hover(null)
    for (const target of targets.values()) target.unsubscribe()
    window.removeEventListener('message',onMessage)
    signal.removeEventListener('abort',dispose)
  }
  signal.addEventListener('abort',dispose,{once:true})
  return { onDrop, dispose, supported:available }
}
