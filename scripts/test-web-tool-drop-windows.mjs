import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { zipSync, strToU8 } from 'fflate'
import { connectWindows } from './windows-test-client.mjs'

const token=crypto.randomUUID().slice(0,8),moduleId=`dev.test.pc_drop_${token}`
const directory=path.resolve('target-check/web-tool-drop/windows',token)
await mkdir(directory,{recursive:true})
const report={checks:[],method:'Tauri native drag event injection with real WebView2 and Rust file IO; isolated application data/profile',cleaned:false}
const guide=(await readFile('skills/firefly-module-author/SKILL.md','utf8')).replace(/\r\n/g,'\n')
const manifest=JSON.parse(guide.split('## 网页工具模板')[1].match(/```json\n([\s\S]*?)\n```/)[1])
manifest.module_id=moduleId;manifest.name={'zh-CN':'PC 拖入测试 '+token};manifest.resources=[]
manifest.tools[0].id=moduleId+'.viewer';manifest.tools[0].name=manifest.name
const script=guide.split('### PC 文件拖入')[1].match(/```js\n([\s\S]*?)\n```/)[1]
const html='<section id="drop-zone"><button id="choose" type="button">选择 TXT</button><p id="drop-hint" hidden>拖入 TXT</p><pre id="text"></pre><p id="status" role="status"></p></section>'
const packagePath=path.join(directory,'native-drop.fftool')
await writeFile(packagePath,zipSync({'manifest.json':strToU8(JSON.stringify(manifest)),'index.html':strToU8(html),'main.js':strToU8(script),'style.css':strToU8('body{margin:0;padding:20px;font:16px system-ui}#drop-zone{min-height:240px;padding:20px;border:2px dashed #777}pre{white-space:pre-wrap}.file-drag-over{border-color:green}')},{level:0}))
const left=path.join(directory,'left.txt'),right=path.join(directory,'right.txt'),png=path.join(directory,'sample.png'),url=path.join(directory,'sample.url')
await writeFile(left,'流萤 PC 拖入 '+token);await writeFile(right,'另一侧 '+token)
await writeFile(png,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/L9sAAAAASUVORK5CYII=','base64'))
await writeFile(url,'[InternetShortcut]\r\nURL=https://example.com/\r\n')
const client=await connectWindows()
const pause=ms=>new Promise(resolve=>setTimeout(resolve,ms))
async function until(fn,...args){for(let i=0;i<180;i++){if(await client.evaluate(fn,...args))return;await pause(100)}throw new Error('Timed out: '+fn)}
async function frame(fn,...args){
  const tree=await client.call('Page.getFrameTree'),find=node=>node.frame.url==='about:srcdoc'?node.frame:node.childFrames?.map(find).find(Boolean),current=find(tree.frameTree)
  assert(current,'No tool iframe')
  const world=await client.call('Page.createIsolatedWorld',{frameId:current.id,worldName:'native-drop-review'})
  const result=await client.call('Runtime.evaluate',{expression:`(${fn})(${args.map(value=>JSON.stringify(value)).join(',')})`,contextId:world.executionContextId,returnByValue:true,awaitPromise:true})
  if(result.exceptionDetails)throw new Error(JSON.stringify(result.exceptionDetails))
  return result.result.value
}
async function untilFrame(fn,...args){for(let i=0;i<150;i++){try{if(await frame(fn,...args))return}catch{}await pause(100)}throw new Error('Tool frame timeout: '+fn)}
const nav=name=>client.evaluate(name=>[...document.querySelectorAll('.nav-button')].find(button=>button.textContent.trim()===name).click(),name)
async function click(selector){await until(selector=>!!document.querySelector(selector)&&!document.querySelector(selector).disabled,selector);await client.evaluate(selector=>document.querySelector(selector).click(),selector)}
async function button(text,scope='body'){await until((text,scope)=>[...document.querySelectorAll(scope+' button')].some(button=>button.textContent.trim()===text&&!button.disabled),text,scope);await client.evaluate((text,scope)=>[...document.querySelectorAll(scope+' button')].find(button=>button.textContent.trim()===text).click(),text,scope)}
async function openTool(name){await nav('工具管理');await until(name=>[...document.querySelectorAll('.all-tool-item')].some(button=>button.querySelector('.all-tool-name')?.textContent===name),name);await client.evaluate(name=>[...document.querySelectorAll('.all-tool-item')].find(button=>button.querySelector('.all-tool-name')?.textContent===name).click(),name);await until(()=>!!document.querySelector('.web-tool-frame')&&!document.querySelector('.web-tool-opening-cover'))}
async function emit(paths,position={x:50,y:50},phase='drop'){await client.invoke('plugin:event|emit',{event:'tauri://drag-'+phase,payload:{paths,position}})}
async function dismissMessages(){await client.evaluate(()=>{const dialog=document.querySelector('.remote-message-dialog[open]');if(!dialog)return;if(dialog.classList.contains('remote-message-required'))throw new Error('Mandatory update in test profile');(dialog.querySelector('.secondary-button')||dialog.querySelector('.primary-button'))?.click()})}
async function drop(selector,paths,phase='drop'){
  await dismissMessages()
  await frame(selector=>document.querySelector(selector).scrollIntoView({block:'center',behavior:'instant'}),selector);await pause(150)
  const inner=await frame(selector=>{const rect=document.querySelector(selector).getBoundingClientRect();return{x:rect.x+rect.width/2,y:rect.y+Math.min(rect.height/2,60)}},selector)
  const position=await client.evaluate(point=>{const rect=document.querySelector('.web-tool-frame').getBoundingClientRect();return{x:(rect.x+point.x)*devicePixelRatio,y:(rect.y+point.y)*devicePixelRatio}},inner)
  assert.equal(await client.evaluate(point=>document.elementFromPoint(point.x/devicePixelRatio,point.y/devicePixelRatio)?.tagName==='IFRAME',position),true,'Drop point must hit the visible iframe')
  await emit(paths,position,phase)
}
async function screenshot(name){const image=await client.call('Page.captureScreenshot',{format:'png'});await writeFile(path.join(directory,name+'.png'),Buffer.from(image.data,'base64'))}
async function check(name,work){await work();report.checks.push(name);console.log('PASS:',name)}
let installed=false
try{
  await until(()=>{document.querySelector('.startup-splash-skip')?.click();const app=document.querySelector('.app-shell');return app&&!app.inert&&getComputedStyle(app).display!=='none'})
  await client.evaluate(()=>{localStorage.setItem('firefly.smart-clipboard.v1','false');localStorage.setItem('firefly.usage-stats.v1','false')})
  await nav('关于应用');await until(()=>document.querySelector('.about-link')?.disabled===false);await dismissMessages()
  await check('existing native fftool drop route installs a real temporary SKILL-based package',async()=>{
    await nav('工具管理');await click('[aria-label="打开工具工作台"]');await click('#studio-tab-import')
    await emit([packagePath]);await until(()=>!!document.querySelector('.module-import-item.import-ready'))
    await button('安装全部（1）','.module-import-batch-actions')
    await until(()=>!!document.querySelector('.module-import-item.import-installed'));installed=true
  })
  await check('installed web tool receives a real UTF-8 file through the native Rust handle bridge',async()=>{
    await openTool(manifest.name['zh-CN']);await untilFrame(()=>!document.querySelector('#drop-hint').hidden)
    await drop('#drop-zone',[left],'enter');await untilFrame(()=>document.querySelector('#drop-zone').classList.contains('file-drag-over'))
    await drop('#drop-zone',[left]);await untilFrame(text=>document.querySelector('#text').textContent===text,await readFile(left,'utf8'))
    assert.equal(await frame(()=>document.querySelector('#drop-zone').classList.contains('file-drag-over')),false)
    await screenshot('installed-tool-drop')
  })
  await check('full-screen tool keeps native drop coordinates and same loader',async()=>{
    await click('[aria-label="更多工具操作"]');await button('全屏显示','[role="menu"]')
    await until(()=>document.documentElement.dataset.toolFullscreen==='true')
    await drop('#drop-zone',[right]);await untilFrame(text=>document.querySelector('#text').textContent===text,await readFile(right,'utf8'))
  })
  await check('installed source-editor preview receives PC drops',async()=>{
    await nav('工具管理');await click('[aria-label="打开工具工作台"]');await click('#studio-tab-installed');await click('#studio-library-module')
    await until(name=>[...document.querySelectorAll('#studio-library-module-list .module-studio-list-item')].some(button=>button.querySelector('strong')?.textContent===name),manifest.name['zh-CN'])
    await client.evaluate(name=>[...document.querySelectorAll('#studio-library-module-list .module-studio-list-item')].find(button=>button.querySelector('strong')?.textContent===name).click(),manifest.name['zh-CN'])
    await button('编辑源码','.module-studio-detail');await button('预览网页工具','.installed-source-editor')
    await until(()=>!!document.querySelector('.installed-web-preview .web-tool-frame'))
    await untilFrame(()=>!!document.querySelector('#drop-zone'))
    await drop('#drop-zone',[left]);await untilFrame(text=>document.querySelector('#text').textContent===text,await readFile(left,'utf8'))
  })
  await check('create-workbench image template accepts real PNG drop and renders its pixels',async()=>{
    await click('#studio-tab-create');await click('[data-tool-kind="web"]')
    await click('[data-template="web-image"]');await pause(100)
    await client.evaluate(()=>{const dialog=document.querySelector('dialog[open]');[...dialog?.querySelectorAll('button')??[]].find(button=>button.textContent.trim()==='使用模板')?.click()})
    await until(()=>!document.querySelector('dialog[open]'))
    await button('窗口预览','#studio-panel-create')
    await until(()=>!!document.querySelector('#studio-panel-create .web-tool-frame'))
    await untilFrame(()=>!!document.querySelector('.image-tool'))
    await drop('#choose',[png]);await untilFrame(()=>document.querySelector('#status').textContent.includes('已载入'))
    assert.equal(await frame(()=>document.querySelector('#preview').width),1)
    await screenshot('workbench-image-drop')
  })
  await check('built-in diff routes each dropped file into its correct side',async()=>{
    const details=await client.invoke('get_module_details',{moduleId:'builtin.text.diff'})
    await openTool(details.manifest.tools[0].name['zh-CN'])
    await untilFrame(()=>!!document.querySelector('#editorLeft'))
    await drop('#editorLeft',[left]);await untilFrame(text=>document.querySelector('#taLeft').value===text,await readFile(left,'utf8'))
    await drop('#editorRight',[right]);await untilFrame(text=>document.querySelector('#taRight').value===text,await readFile(right,'utf8'))
  })
  await check('existing URL shortcut drop route opens its native website form',async()=>{
    await nav('网站');await emit([url])
    await until(()=>!!document.querySelector('dialog[open] input[value="https://example.com/"]')||[...document.querySelectorAll('dialog[open] input')].some(input=>input.value==='https://example.com/'))
    await button('取消','dialog[open]')
  })
}catch(error){
  report.error=String(error)
  report.page=await client.evaluate(()=>({text:document.body.innerText.slice(-6000),frames:document.querySelectorAll('iframe').length,errors:[...document.querySelectorAll('.error,.editor-status')].map(node=>node.textContent)}))
  report.events=client.events
  try{report.frame=await frame(()=>document.body.innerText)}catch{}
  await screenshot('failure')
  throw error
}finally{
  try{await nav('首页');if(installed)await client.invoke('delete_module',{moduleId});report.cleaned=true}catch(error){report.cleanupError=String(error)}
  await writeFile(path.join(directory,'verification.json'),JSON.stringify(report,null,2)+'\n')
  client.close()
}
console.log(JSON.stringify({checks:report.checks.length,cleaned:report.cleaned,directory}))
