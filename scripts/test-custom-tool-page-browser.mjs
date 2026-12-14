import assert from 'node:assert/strict'
import { before, after, test } from 'node:test'
import { readFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import { chromium } from 'playwright-core'

let server, browser, origin
const directory = path.resolve('target-check/custom-tool-page')
before(async () => {
  await mkdir(directory, { recursive: true })
  const root = path.resolve('dist')
  server = createServer(async (request, response) => {
    const pathname = new URL(request.url, 'http://localhost').pathname, file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname))
    if (!file.startsWith(root + path.sep)) { response.writeHead(404); response.end(); return }
    try { response.setHeader('Content-Type', { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css' }[path.extname(file)] || 'application/octet-stream'); response.end(await readFile(file)) }
    catch { response.writeHead(404); response.end() }
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve)); origin = `http://127.0.0.1:${server.address().port}`
  const chrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe'
  browser = await chromium.launch({ headless: true, executablePath: process.env.FIREFLY_TEST_BROWSER || (existsSync(chrome) ? chrome : 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe') })
})
after(async () => { await browser?.close(); if (server) await new Promise(resolve => server.close(resolve)) })

async function fixture(t, width = 390) {
  const context = await browser.newContext({ viewport: { width, height: 900 } }); t.after(() => context.close())
  const page = await context.newPage(), errors = []
  page.setDefaultTimeout(10000)
  page.on('pageerror', error => errors.push(error.message)); t.after(() => assert.deepEqual(errors, []))
  await page.addInitScript(() => {
    const text = { description: '', category: '开发与文本', builtin: true, custom: false, pipeline_compatible: true, ui_kind: 'text', aliases: [], tags: [] }
    const tools = [
      { ...text, id: 'text.case', name: '大小写转换', actions: [{ id: 'upper', label: '大写' }, { id: 'lower', label: '小写' }] },
      { ...text, id: 'base64.convert', name: 'Base64 编解码', actions: [{ id: 'encode', label: '编码' }, { id: 'decode', label: '解码' }] },
    ]
    const custom = []
    window.saveCalls = []; window.trialCalls = []; window.failSave = false; window.delaySave = false
    window.__TAURI_INTERNALS__ = { invoke: async (command, args) => {
      if (command === 'list_tools') return structuredClone(tools)
      if (command === 'list_custom_tools') return structuredClone(custom)
      if (['list_favorites', 'list_recent_tools', 'list_modules', 'list_websites'].includes(command)) return []
      if (command === 'run_text_tool') {
        window.trialCalls.push(args)
        return args.toolId === 'text.case' ? args.input.toUpperCase() : btoa(args.input)
      }
      if (command === 'save_custom_tool') {
        window.saveCalls.push(JSON.parse(JSON.stringify(args.tool)))
        if (window.delaySave) await new Promise(resolve => window.releaseSave = resolve)
        if (window.failSave) throw new Error('测试保存失败，请重试')
        const saved = { ...JSON.parse(JSON.stringify(args.tool)), id: args.tool.id || 'custom.page-test' }
        const index = custom.findIndex(tool => tool.id === saved.id)
        if (index < 0) custom.push(saved); else custom[index] = saved
        const descriptor = { ...text, ...saved, builtin: false, custom: true, pipeline_compatible: false, actions: [{ id: 'run', label: '运行' }] }
        const toolIndex = tools.findIndex(tool => tool.id === saved.id)
        if (toolIndex < 0) tools.push(descriptor); else tools[toolIndex] = descriptor
        return saved
      }
      return null
    } }
  })
  await page.goto(origin)
  await page.locator('.nav-button').filter({ hasText: '工具管理' }).evaluate(button => button.click())
  await page.getByRole('button', { name: '创建自动化工具', exact: true }).click()
  await page.locator('#custom-name').waitFor()
  return page
}
async function choose(page, label, option) {
  await page.getByRole('button', { name: label, exact: true }).click()
  await page.getByRole('option', { name: option, exact: true }).click()
}
const back = page => page.locator('.top-title .top-icon-button').click()

test('trial feeds each step the preceding output without saving or recording use', async t => {
  const page = await fixture(t)
  await page.getByRole('button', { name: '添加步骤', exact: true }).click()
  await choose(page, '第 2 步工具', 'Base64 编解码')
  const trial = page.locator('.automation-trial')
  await trial.locator(':scope > summary').click()
  const input = trial.getByRole('textbox', { name: '测试输入' })
  const run = trial.getByRole('button', { name: '试运行', exact: true })
  await input.fill('firefly')
  const [inputBounds, runBounds] = await Promise.all([input.boundingBox(), run.boundingBox()])
  assert(Math.abs(inputBounds.x - runBounds.x) < 1 && Math.abs(inputBounds.width - runBounds.width) < 1)
  await run.click()
  const output = trial.getByRole('textbox', { name: '输出结果' })
  await output.waitFor()
  assert.equal(await output.inputValue(), Buffer.from('FIREFLY').toString('base64'))
  assert.deepEqual(await page.evaluate(() => window.trialCalls.map(call => [call.toolId, call.input, call.recordUsage])), [
    ['text.case', 'firefly', false], ['base64.convert', 'FIREFLY', false],
  ])
  assert.equal(await page.evaluate(() => window.saveCalls.length), 0)
})

for (const width of [320, 390, 1280]) test(`automation has a standalone page and preserves metadata and ordered steps when saving at ${width}px`, async t => {
  const page = await fixture(t, width)
  if (width === 320) await page.evaluate(() => document.documentElement.style.setProperty('--app-font-scale', '1.25'))
  assert.equal(await page.locator('dialog[open]').count(), 0)
  assert.equal(await page.locator('.top-title .tool-title').textContent(), '创建自动化工具')
  const step = page.locator('.automation-node').first()
  const trigger = step.getByRole('button', { name: '第 1 步工具', exact: true })
  const [name, category, arrow, pickerButton, operation, more] = await Promise.all([
    trigger.locator('strong').boundingBox(), trigger.locator('small').boundingBox(), trigger.locator('svg').boundingBox(),
    trigger.boundingBox(), step.locator('.automation-segments').boundingBox(), step.locator('.automation-more button').boundingBox(),
  ])
  assert(Math.abs(category.y - name.y - name.height - 2) < 1)
  assert(Math.abs(arrow.y + arrow.height / 2 - (name.y + category.y + category.height) / 2) < 1)
  const adjacentControl = width >= 1024 ? operation : more
  assert(Math.abs(pickerButton.y - adjacentControl.y) < 1 && Math.abs(pickerButton.height - adjacentControl.height) < 1)
  await page.locator('#custom-name').fill('页面自动化')
  if (width < 600) await page.locator('.automation-identity-settings > summary').click()
  else {
    assert.equal(await page.locator('.automation-trial').getAttribute('open'), '')
    const [group, tags] = await Promise.all([page.locator('#custom-group').boundingBox(), page.locator('#custom-tags').boundingBox()])
    assert(group.y + group.height < tags.y && Math.abs(group.x - tags.x) < 1 && Math.abs(group.width - tags.width) < 1)
    await page.waitForFunction(() => {
      const flow = document.querySelector('.automation-flow').getBoundingClientRect()
      const identity = document.querySelector('.automation-identity').getBoundingClientRect()
      const trial = document.querySelector('.automation-trial').getBoundingClientRect()
      return Math.abs(flow.top - identity.top) < 1 && Math.abs(flow.bottom - trial.bottom) < 1
    })
  }
  await page.locator('#custom-description').fill('按步骤处理文字')
  await page.locator('#custom-tags').fill('编码，文本,编码')
  if (width < 600) {
    await page.getByRole('button', { name: '编辑自动化图标' }).click()
    await page.getByRole('dialog', { name: '工具图标' }).waitFor()
  }
  await choose(page, '选择内置图标', '代码')
  await page.getByRole('button', { name: '添加步骤', exact: true }).click()
  const picker = page.getByRole('button', { name: '第 2 步工具', exact: true })
  await picker.click()
  await page.getByRole('searchbox', { name: '搜索步骤工具' }).fill('Base64')
  assert.equal(await page.getByRole('option').count(), 1)
  await page.evaluate(() => window.dispatchEvent(new Event('firefly:native-back')))
  await page.locator('.workspace-sheet[aria-labelledby="automation-picker-title"]').waitFor({ state: 'hidden' })
  assert.equal(await picker.evaluate(node => node === document.activeElement), true)
  await choose(page, '第 2 步工具', 'Base64 编解码')
  await page.getByRole('button', { name: '第 2 步更多操作' }).click()
  await page.getByRole('button', { name: '上移第 2 步', exact: true }).click()
  assert.equal(await trigger.locator('strong').textContent(), 'Base64 编解码')
  await page.getByRole('button', { name: '第 2 步更多操作' }).click()
  await page.getByRole('button', { name: '删除第 2 步', exact: true }).click()
  await page.getByRole('button', { name: '第 1 步更多操作' }).click()
  assert.equal(await page.getByRole('button', { name: '删除第 1 步', exact: true }).isDisabled(), true)
  await page.getByRole('button', { name: '第 1 步更多操作' }).click()
  for (let step = 1; step < 8; step++) await page.getByRole('button', { name: '添加步骤', exact: true }).click()
  assert.equal(await page.getByRole('button', { name: '添加步骤', exact: true }).isDisabled(), true)
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false)
  if (width < 600) assert.equal(await page.locator('.custom-tool-actions').evaluate(bar => {
    const { left, right, bottom } = bar.getBoundingClientRect()
    return getComputedStyle(bar).position === 'fixed' && left === 0 && right === innerWidth && Math.abs(bottom - innerHeight) < 1
  }), true)
  else {
    const [flow, trial] = await Promise.all([page.locator('.automation-flow').boundingBox(), page.locator('.automation-trial').boundingBox()])
    assert(Math.abs(flow.y + flow.height - trial.y - trial.height) < 1)
    assert.equal(await page.locator('.custom-tool-actions').evaluate(card => {
      const panel = document.querySelector('.automation-flow')
      return ['borderRadius', 'backgroundColor', 'boxShadow'].every(key => getComputedStyle(card)[key] === getComputedStyle(panel)[key])
    }), true)
  }
  await page.screenshot({ path: path.join(directory, `creator-${width}.png`) })
  await page.getByRole('button', { name: '保存工具', exact: true }).click()
  await page.locator('.editor-open .tool-title').filter({ hasText: '页面自动化' }).waitFor()
  const saved = await page.evaluate(() => window.saveCalls[0])
  assert.equal(saved.name, '页面自动化'); assert.equal(saved.description, '按步骤处理文字'); assert.equal(saved.icon, 'code')
  assert.deepEqual(saved.tags, ['编码', '文本']); assert.equal(saved.steps.length, 8); assert.deepEqual(saved.steps[0], { tool_id: 'base64.convert', action: 'encode' })
  await back(page)
  assert.equal(await page.locator('.top-title .tool-title').textContent(), '工具管理')
})

test('return and cancel discard unsaved automation without saving and preserve the manager history', async t => {
  const page = await fixture(t)
  await page.locator('#custom-name').fill('不应保存')
  await page.evaluate(() => window.dispatchEvent(new Event('firefly:native-back')))
  await page.getByRole('button', { name: '创建自动化工具', exact: true }).waitFor()
  await page.getByRole('button', { name: '创建自动化工具', exact: true }).click()
  assert.equal(await page.locator('#custom-name').inputValue(), '')
  await page.getByRole('button', { name: '取消', exact: true }).click()
  await page.getByRole('button', { name: '创建自动化工具', exact: true }).waitFor()
  assert.equal(await page.evaluate(() => window.saveCalls.length), 0)
  await back(page)
  assert.equal(await page.locator('.top-title .top-brand').count(), 1)
})

test('saving blocks duplicate submission and navigation, and a failure keeps the form retryable', async t => {
  const page = await fixture(t)
  await page.locator('#custom-name').fill('保存重试')
  await page.evaluate(() => { window.delaySave = true; window.failSave = true })
  await page.getByRole('button', { name: '保存工具', exact: true }).click()
  await page.waitForFunction(() => typeof window.releaseSave === 'function')
  assert.equal(await page.locator('#custom-name').isDisabled(), true)
  assert.equal(await page.locator('.top-title .top-icon-button').isDisabled(), true)
  await page.evaluate(() => { document.getElementById('custom-tool-form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); window.dispatchEvent(new Event('firefly:native-back')) })
  assert.equal(await page.locator('#custom-tool-form').count(), 1)
  assert.equal(await page.evaluate(() => window.saveCalls.length), 1)
  await page.evaluate(() => { window.releaseSave(); window.delaySave = false })
  await page.getByRole('alert').filter({ hasText: '测试保存失败' }).waitFor()
  assert.equal(await page.locator('#custom-name').inputValue(), '保存重试')
  await page.evaluate(() => window.failSave = false)
  await page.getByRole('button', { name: '保存工具', exact: true }).click()
  await page.locator('.editor-open .tool-title').filter({ hasText: '保存重试' }).waitFor()
})

test('editing returns to the original tool and input, updates in place, and does not leave editor history behind', async t => {
  const page = await fixture(t)
  await page.locator('#custom-name').fill('编辑页面')
  await page.getByRole('button', { name: '保存工具', exact: true }).click()
  await page.locator('#tool-input').fill('保留输入内容')
  await page.getByRole('button', { name: '编辑自动化工具', exact: true }).click()
  assert.equal(await page.locator('.top-title .tool-title').textContent(), '编辑自动化工具')
  await page.locator('#custom-name').fill('取消修改')
  await back(page)
  assert.equal(await page.locator('#tool-input').inputValue(), '保留输入内容')
  assert.equal(await page.locator('.top-title .tool-title').textContent(), '编辑页面')
  await page.getByRole('button', { name: '编辑自动化工具', exact: true }).click()
  assert.equal(await page.locator('#custom-name').inputValue(), '编辑页面')
  await page.locator('#custom-name').fill('已更新的页面')
  await page.getByRole('button', { name: '保存工具', exact: true }).click()
  await page.locator('.editor-open .tool-title').filter({ hasText: '已更新的页面' }).waitFor()
  assert.equal(await page.locator('#tool-input').inputValue(), '保留输入内容')
  assert.equal(await page.evaluate(() => window.saveCalls[1].id), 'custom.page-test')
  await back(page)
  assert.equal(await page.locator('.top-title .tool-title').textContent(), '工具管理')
})

test('editing from tool management returns to tool management after saving', async t => {
  const page = await fixture(t)
  await page.locator('#custom-name').fill('管理入口编辑')
  await page.getByRole('button', { name: '保存工具', exact: true }).click()
  await page.locator('.editor-open .tool-title').filter({ hasText: '管理入口编辑' }).waitFor()
  await back(page)
  await page.getByRole('button', { name: '更多工具操作', exact: true }).click()
  await page.getByRole('menuitem', { name: '编辑工具', exact: true }).click()
  await page.locator('.all-tool-item').filter({ hasText: '管理入口编辑' }).click()
  await page.locator('#custom-name').fill('已通过管理入口修改')
  await page.getByRole('button', { name: '保存工具', exact: true }).click()
  await page.getByRole('button', { name: '创建自动化工具', exact: true }).waitFor()
  assert.equal(await page.locator('.top-title .tool-title').textContent(), '工具管理')
  assert.equal(await page.locator('.all-tool-item').filter({ hasText: '已通过管理入口修改' }).count(), 1)
})
