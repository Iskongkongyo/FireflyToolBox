import assert from 'node:assert/strict'
import { test, before, after } from 'node:test'
import { readFile, mkdir, writeFile } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import path from 'node:path'
import { createServer } from 'node:http'
import { build } from 'esbuild'
import { chromium } from 'playwright-core'

let server, browser, origin
const directory = path.resolve('target-check/web-tool-drop/browser')
const bundle = await build({entryPoints:['scripts/web-tool-drop-fixture.mjs'],bundle:true,write:false,format:'esm',platform:'browser'})
const results = []
before(async()=>{
  await mkdir(directory,{recursive:true})
  const root=path.resolve('public')
  server=createServer(async(req,res)=>{
    const pathname=new URL(req.url,'http://localhost').pathname
    if(pathname==='/'){res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<!doctype html><style>body{margin:0}#spacer{height:180px}#host{margin:24px}#outside-host{height:60px}</style><div id="spacer"></div><div id="host"></div><button id="outside-host">Outside frame</button>');return}
    if(pathname==='/fixture.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].text);return}
    const file=path.resolve(root,'.'+pathname)
    if(!file.startsWith(root+path.sep)){res.writeHead(404);res.end();return}
    try{res.setHeader('Content-Type','text/javascript');res.end(await readFile(file))}catch{res.writeHead(404);res.end()}
  })
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));origin=`http://127.0.0.1:${server.address().port}`
  const chrome='C:/Program Files/Google/Chrome/Application/chrome.exe'
  browser=await chromium.launch({headless:true,executablePath:existsSync(chrome)?chrome:'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'})
})
after(async()=>{await browser?.close();if(server)await new Promise(resolve=>server.close(resolve));await writeFile(path.join(directory,'verification.json'),JSON.stringify([...new Set(results)],null,2)+'\n')})
async function fixture(t,settings={},scale=1){
  const context=await browser.newContext({viewport:{width:1120,height:900},deviceScaleFactor:scale})
  t.after(()=>context.close())
  const page=await context.newPage(),errors=[]
  page.on('pageerror',error=>errors.push(error.message));t.after(()=>assert.deepEqual(errors,[]))
  await page.goto(origin)
  await page.evaluate(async settings=>{window.fixture=await import('/fixture.js');await window.fixture.start(document.querySelector('#host'),settings)},settings)
  const frame=page.frames().find(frame=>frame.parentFrame())
  if (!settings.script) await frame.waitForFunction(()=>!!window.dropProbe)
  else await frame.waitForSelector('#choose')
  t.after(()=>results.push(t.name))
  return {page,frame}
}
async function drop(page,frame,selector,paths,phase='drop'){
  const element=frame.locator(selector)
  await element.scrollIntoViewIfNeeded()
  const rect=await element.boundingBox()
  return page.evaluate(({point,paths,phase})=>window.fixture.drag({type:phase,paths,position:{x:point.x*devicePixelRatio,y:point.y*devicePixelRatio}}),{point:{x:rect.x+rect.width/2,y:rect.y+rect.height/2},paths,phase})
}
const paths=names=>names.map(name=>'C:\\drop-fixtures\\'+name)
async function accepted(frame,count){await frame.waitForFunction(count=>window.dropProbe.accepted.length===count,count)}
async function failure(frame,code){await frame.waitForFunction(code=>document.querySelector('#failure').textContent.startsWith(code),code)}
async function active(page,count){await page.waitForFunction(count=>window.nativeDropStats.active.size===count,count)}

test('PC sandbox accepts one UTF-8 file, clears hover, and exposes handles without paths',async t=>{
  const {page,frame}=await fixture(t)
  assert.equal(await frame.evaluate(()=>window.dropProbe.supportsDrop),true)
  await drop(page,frame,'#left-child',paths(['中文.TXT']),'enter')
  await frame.waitForFunction(()=>document.querySelector('#left').classList.contains('over'))
  await drop(page,frame,'#left-child',paths(['中文.TXT']))
  await accepted(frame,1);await active(page,0)
  const value=await frame.evaluate(()=>({item:window.dropProbe.accepted[0],messages:JSON.stringify(window.dropProbe.messages),over:document.querySelector('#left').classList.contains('over')}))
  assert.equal(value.item.side,'left');assert.equal(value.item.content[0],'流萤工具箱\nhello');assert.equal(value.over,false)
  assert.ok(!value.messages.includes('drop-fixtures'))
})
test('multi-file drop streams large inputs without reading the entire file at import',async t=>{
  const {page,frame}=await fixture(t)
  await drop(page,frame,'#right',paths(['small.txt','large.bin']))
  await accepted(frame,1);await active(page,0)
  const value=await frame.evaluate(()=>window.dropProbe.accepted[0])
  assert.deepEqual(value.names,['small.txt','large.bin']);assert.equal(value.content[1],'32:1')
  assert.ok(await page.evaluate(()=>window.nativeDropStats.reads.every(value=>value.length<=1048576)))
})
test('single-file, mixed formats, no extension and batch count limits reject before opening',async t=>{
  const {page,frame}=await fixture(t)
  for(const [selector,names,code]of [['#left',['a.txt','b.txt'],'FILE_COUNT_LIMIT'],['#right',['a.txt','bad.exe'],'FILE_TYPES_INVALID'],['#left',['txt'],'FILE_TYPES_INVALID'],['#right',Array.from({length:65},(_,i)=>i+'.txt'),'FILE_COUNT_LIMIT']]){
    await frame.locator('#failure').evaluate(el=>{el.textContent=''})
    await drop(page,frame,selector,paths(names));await failure(frame,code)
  }
  assert.equal(await page.evaluate(()=>window.nativeDropStats.opened.length),0)
})
test('native directory and size rejection roll back every already opened file',async t=>{
  const {page,frame}=await fixture(t)
  for(const [bad,code]of [['directory.txt','FILE_OPEN'],['oversized.bin','FILE_INPUT_LIMIT']]){
    await drop(page,frame,'#right',paths(['good.txt',bad]));await failure(frame,code);await active(page,0)
  }
  assert.equal(await page.evaluate(()=>window.nativeDropStats.opened.length),2)
})
test('disabled and unregistered areas, outer window and modal overlays never receive files',async t=>{
  const {page,frame}=await fixture(t)
  await drop(page,frame,'#outside',paths(['a.txt']))
  await frame.locator('#left').evaluate(el=>el.setAttribute('aria-disabled','true'))
  await drop(page,frame,'#left',paths(['a.txt']))
  await page.evaluate(()=>{const cover=document.createElement('div');cover.id='cover';cover.style='position:fixed;inset:0;background:#ccc;z-index:99999';document.body.append(cover)})
  await drop(page,frame,'#right',paths(['a.txt']))
  await page.locator('#cover').evaluate(el=>el.remove())
  const button=await page.locator('#outside-host').boundingBox()
  await page.evaluate(p=>window.fixture.drag({type:'drop',paths:['C:\\drop-fixtures\\a.txt'],position:{x:p.x,y:p.y}}),{x:button.x+10,y:button.y+10})
  await frame.evaluate(()=>window.dropProbe.unsub.forEach(fn=>fn()))
  await drop(page,frame,'#right',paths(['a.txt']))
  await page.waitForTimeout(100)
  assert.equal(await page.evaluate(()=>window.nativeDropStats.opened.length),0)
})
for(const scale of [1.25,1.5,2])test(`native physical coordinates hit correct region after scrolling and fullscreen at ${scale*100}%`,async t=>{
  const {page,frame}=await fixture(t,{},scale)
  await drop(page,frame,'#left-child',paths(['first.txt']));await accepted(frame,1)
  await page.evaluate(()=>window.fixture.fullscreen(true))
  await drop(page,frame,'#right',paths(['second.txt']));await accepted(frame,2)
  assert.deepEqual(await frame.evaluate(()=>window.dropProbe.accepted.map(item=>item.side)),['left','right'])
})
test('unsupported environment retains picker API and treats drop registration as a no-op',async t=>{
  const {page,frame}=await fixture(t,{enabled:false})
  assert.equal(await frame.evaluate(()=>window.dropProbe.supportsDrop),false)
  assert.equal(await drop(page,frame,'#left',paths(['a.txt'])),false)
  assert.equal(await frame.evaluate(()=>typeof window.dropProbe.files.open),'function')
  assert.equal(await page.evaluate(()=>window.nativeDropStats.opened.length),0)
})
test('fake claims and sandbox-supplied paths cannot open native files',async t=>{
  const {page,frame}=await fixture(t)
  const run=await page.evaluate(()=>[...window.nativeDropStats.runs.keys()][0])
  await frame.evaluate(run=>{
    for(const operation of ['acceptDrop','openDropped'])parent.postMessage({fireflyWebTool:true,type:'stream',id:run,requestId:'forged-'+operation,operation,dropId:'forged',targetId:'drop-1',paths:['C:\\secret.txt'],path:'C:\\secret.txt'},'*')
  },run)
  await page.waitForTimeout(100)
  assert.equal(await page.evaluate(()=>window.nativeDropStats.opened.length),0)
})
test('unregistering or stopping while native import is pending cleans up partial batches',async t=>{
  for(const action of ['unsubscribe','stop']){
    const {page,frame}=await fixture(t)
    await page.evaluate(()=>{window.holdNativeDropOpen=true})
    await drop(page,frame,'#right',paths(['pending.txt']))
    await page.waitForFunction(()=>typeof window.finishNativeDropOpen==='function')
    if(action==='unsubscribe')await frame.evaluate(()=>window.dropProbe.unsub[1]())
    else await page.evaluate(()=>window.fixture.stop())
    await page.evaluate(()=>{window.holdNativeDropOpen=false;window.finishNativeDropOpen()})
    await active(page,0)
    assert.equal(await page.evaluate(()=>document.querySelectorAll('.web-tool-frame').length),action==='stop'?0:1)
  }
})
test('callback failure releases delivered handles and keeps the tool usable',async t=>{
  const {page,frame}=await fixture(t)
  await frame.evaluate(()=>{window.dropProbe.failCallback=true})
  await drop(page,frame,'#right',paths(['a.txt','b.txt']));await active(page,0)
  await frame.waitForFunction(()=>document.querySelector('#failure').textContent.includes('Callback failed'))
  await frame.evaluate(()=>{window.dropProbe.failCallback=false})
  await drop(page,frame,'#left',paths(['retry.txt']));await accepted(frame,1)
})

test('exactly 64 inputs fit one batch and a consumed native token cannot be replayed',async t=>{
  const {page,frame}=await fixture(t)
  await drop(page,frame,'#right',paths(Array.from({length:64},(_,i)=>i+'.txt')))
  await accepted(frame,1);await active(page,0)
  assert.equal(await page.evaluate(()=>window.nativeDropStats.opened.length),64)
  await frame.evaluate(()=>{
    const event=window.dropProbe.messages.find(value=>value.type==='fileDrag'&&value.phase==='drop')
    parent.postMessage({fireflyWebTool:true,id:event.id,type:'stream',operation:'acceptDrop',requestId:'replay',targetId:'drop-2',dropId:event.dropId},'*')
  })
  await page.waitForTimeout(100)
  assert.equal(await page.evaluate(()=>window.nativeDropStats.opened.length),64)
})
test('nested regions prefer the innermost target and subscriptions respect the 32-region cap',async t=>{
  const {page,frame}=await fixture(t)
  await frame.evaluate(()=>{
    const {files}=window.dropProbe
    files.onDrop(document.querySelector('#left-child'),async values=>{
      document.querySelector('#result').textContent='inner'
      for(const file of values)await file.close()
    },{extensions:['txt']})
    for(let i=0;i<29;i++)files.onDrop(document.createElement('div'),()=>{})
    try{files.onDrop(document.createElement('div'),()=>{})}catch(error){document.querySelector('#failure').textContent=error.code}
  })
  assert.equal(await frame.locator('#failure').textContent(),'FILE_BUSY')
  await drop(page,frame,'#left-child',paths(['inner.txt']))
  await frame.waitForFunction(()=>document.querySelector('#result').textContent==='inner');await active(page,0)
})
test('the SKILL TXT example runs unchanged in the real sandbox and releases its input',async t=>{
  const guide=await readFile('skills/firefly-module-author/SKILL.md','utf8')
  const script=guide.split('### PC 文件拖入')[1].match(/```js\r?\n([\s\S]*?)\r?\n```/)[1]
  const html='<section id="drop-zone"><button id="choose" type="button">选择 TXT</button><p id="drop-hint" hidden>拖入</p><pre id="text"></pre><p id="status" role="status"></p></section>'
  const {page,frame}=await fixture(t,{script,html})
  await drop(page,frame,'#drop-zone',paths(['guide.txt']))
  await frame.waitForFunction(()=>document.querySelector('#text').textContent==='流萤工具箱\nhello');await active(page,0)
  assert.equal(await frame.locator('#drop-hint').isVisible(),true)
})

test('leaving the window immediately after drop preserves the pending asynchronous claim',async t=>{
  const {page,frame}=await fixture(t)
  await frame.locator('#left').scrollIntoViewIfNeeded()
  const rect=await frame.locator('#left').boundingBox()
  await page.evaluate(({x,y})=>{
    window.fixture.drag({type:'drop',paths:['C:\\drop-fixtures\\leave.txt'],position:{x:x*devicePixelRatio,y:y*devicePixelRatio}})
    window.fixture.drag({type:'leave'})
  },{x:rect.x+40,y:rect.y+40})
  await accepted(frame,1);await active(page,0)
})
