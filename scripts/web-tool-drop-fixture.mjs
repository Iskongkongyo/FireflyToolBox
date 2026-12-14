import { mountWebTool, forwardWebToolFileDrag, stopBrowserModule, setWebToolFullscreen } from '../src/services/browserModule.ts'
import { nativeWebFiles } from '../src/services/webToolNativeFiles.ts'

export { forwardWebToolFileDrag as drag, stopBrowserModule as stop, setWebToolFullscreen as fullscreen }
export async function start(container, settings = {}) {
  const stats = { opened:[], closed:[], reads:[], requests:[], runs:new Map(), active:new Map(), serial:0 }
  window.nativeDropStats = stats
  window.__TAURI_INTERNALS__ = {
    convertFileSrc: (value, protocol) => `http://${protocol}.localhost${value}`,
    async invoke(command, args) {
      stats.requests.push(command)
      if (command === 'web_file_begin_run') { stats.runs.set(args.run, args.inputLimit); return }
      if (command === 'web_file_close_run') {
        stats.runs.delete(args.run)
        for (const [id,file] of stats.active) if (file.run === args.run) { stats.active.delete(id); stats.closed.push(id) }
        return
      }
      if (command === 'web_file_open') {
        if (window.holdNativeDropOpen) await new Promise(resolve => { window.finishNativeDropOpen = resolve })
        if (!stats.runs.has(args.run)) throw 'FILE_CANCELED: run closed'
        const name = args.path.split(/[\\/]/).pop()
        if (name === 'directory.txt') throw 'FILE_OPEN: 请选择普通文件。'
        const bytes = new TextEncoder().encode('流萤工具箱\nhello')
        const size = name === 'large.bin' ? 40 * 1024 * 1024 : name === 'oversized.bin' ? 2 ** 31 + 1 : bytes.length
        if (size > stats.runs.get(args.run)) throw 'FILE_INPUT_LIMIT: 所选文件超过工具读取上限。'
        const id = (++stats.serial).toString(16).padStart(32,'0')
        stats.active.set(id,{ run:args.run,bytes,size })
        stats.opened.push({ id,run:args.run,path:args.path })
        return { id,name,size,mime_type:name.endsWith('.txt')?'text/plain':'application/octet-stream',seekable:true }
      }
      if (command === 'web_file_read') {
        const file = stats.active.get(args.id)
        if (!file || file.run !== args.run) throw 'FILE_SCOPE: stale handle'
        stats.reads.push({ offset:args.offset,length:args.length })
        if (file.size > 1024 * 1024) return new Uint8Array(Math.max(0, Math.min(args.length,file.size-args.offset))).fill(42).buffer
        return file.bytes.slice(args.offset,args.offset+args.length).buffer
      }
      if (command === 'web_file_close') { stats.active.delete(args.id); stats.closed.push(args.id); return }
      throw new Error('Unexpected command: '+command)
    },
  }
  await mountWebTool(container, {
    moduleId:'preview.native-drop', files:nativeWebFiles, fileDropEnabled:settings.enabled !== false,
    inputBytes:2 ** 31, outputBytes:2 ** 31, timeoutMs:15000, networkHosts:[], resources:[],
    html:settings.html ?? '<main id="outer"><button id="choose" type="button">Choose</button><section id="left"><span id="left-child">Single TXT</span></section><section id="right"><span>Multiple files</span></section><aside id="outside">No drop target</aside><output id="result">Ready</output><output id="failure"></output></main>',
    css:'body{margin:0;padding:16px;font:16px system-ui}main{max-width:900px;margin:auto}section{height:120px;border:2px solid #ccc;margin:20px 0;padding:12px}section.over{border-color:green}aside{height:60px}output{display:block;overflow-wrap:anywhere}',
    script:settings.script ?? `export function mount({files,signal}) {
      const probe=window.dropProbe={supportsDrop:files.supportsDrop,events:[],accepted:[],messages:[],files,unsub:[]};
      window.addEventListener('message',event=>{if(event.source===parent)probe.messages.push(event.data)});
      const showError=error=>{document.querySelector('#failure').textContent=error.code+':'+error.message};
      const accept=side=>async values=>{
        if(probe.failCallback)throw new Error('Callback failed');
        try {
          const content=[];
          for(const file of values) {
            if(file.size<=1048576) content.push(await(await file.blob()).text());
            else {const first=await file.read(0,32),last=await file.read(file.size-1,1);content.push(first.length+':'+last.length)}
          }
          probe.accepted.push({side,names:values.map(file=>file.name),content});
          document.querySelector('#result').textContent=JSON.stringify(probe.accepted);
        } finally {for(const file of values)await file.close()}
      };
      for(const [side,multiple,extensions]of [['left',false,['txt']],['right',true,['txt','bin']]]) {
        const element=document.getElementById(side);
        probe.unsub.push(files.onDrop(element,accept(side),{multiple,extensions,signal,onDrag:active=>{probe.events.push({side,active});element.classList.toggle('over',active)},onError:showError}));
      }
      document.querySelector('#choose').onclick=async()=>{try{const file=await files.open({extensions:['txt']});if(file)await accept('picker')([file])}catch(error){showError(error)}};
      return()=>probe.unsub.forEach(fn=>fn());
    }`,
    openFile:async()=>null, saveFile:async()=>false,
    onError:message=>{throw new Error(message)}, onFileStatus:status=>{window.dropStatus=status},
  })
  return stats
}
