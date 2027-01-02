/** Render our own packaged JS off screen. No desktop windows, system input or external browser. */
import { app, BrowserWindow, ipcMain, nativeTheme } from 'electron'
import { join, resolve } from 'node:path'
import { mkdirSync, mkdtempSync, writeFileSync, copyFileSync, existsSync } from 'node:fs'
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { Engine } from '../src/main/engine'
import { AttachmentStore } from '../src/main/attachments'
import { localEndpoint } from '../src/main/local-client'
import { Store } from '../src/main/store'
import type { Action } from '../src/common/types'
import { TestPort } from './fixture'
import { WebSocketServer } from 'ws'
import { once } from 'node:events'
import { englishDetails, englishHistory, englishSnapshot } from '../src/main/presentation'
import { trayItems } from '../src/main/tray'
import { Menu } from 'electron'
const out = resolve(process.env.FLOW_RENDER_DIR || '.tmp/render')
mkdirSync(out, { recursive: true })
const scratch = mkdtempSync(resolve('.tmp/renderer-'))
const data = join(scratch, 'app')
mkdirSync(data)
app.setPath('userData', data)
app.setPath('sessionData', data)
app.disableHardwareAcceleration()
app.commandLine.appendSwitch('disable-gpu')
app.commandLine.appendSwitch('disable-background-timer-throttling')
const assets = resolve('release', 'ShiroCue', 'resources', 'app.asar')
const errors: string[] = [],
  shots: any[] = []
const go = async () => {
  await app.whenReady()
  nativeTheme.themeSource = 'light'
  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 846,
    frame: false,
    useContentSize: true,
    webPreferences: {
      offscreen: true,
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      preload: join(assets, 'preload.cjs'),
    },
  })
  const wc = win.webContents
  wc.setFrameRate(12)
  wc.on('console-message', (details) => {
    if (details.level === 'error') {
      console.error('UI:', String(details.message).slice(0, 300))
      errors.push(details.message)
    }
  })
  let autoAddress: string | undefined
  const attachments = new AttachmentStore(join(scratch, 'attachments'))
  const candidate = join(scratch, 'queue-attachment.txt')
  writeFileSync(candidate, 'ShiroCue test attachment')
  const newEngine = (file: string) => {
    const db = new Store(file)
    return new Engine(db, new TestPort(), {
      autoConnect: async () => localEndpoint(autoAddress),
      changed: () => {
        if (!win.isDestroyed()) wc.send('flow:change')
      },
    }, Date.now, attachments)
  }
  let eng = newEngine(':memory:')
  const snap = () => {
    const shot = eng.snapshot()
    shot.external.scanned = Date.now()
    shot.external.candidates = [
      {
        threadId: 'demo-private',
        turnId: 'demo-external',
        title: '整理周报中的项目里程碑',
        source: 'Codex 桌面版',
        cwd: 'D:\\Projects\\Weekly',
        startedAt: Date.now() - 52000,
      },
    ]
    return shot
  }
  let en = false
  ipcMain.handle('flow:snapshot', () => (en ? englishSnapshot(snap()) : snap()))
  ipcMain.handle('flow:detail', (_e, id) => (en ? englishDetails(eng.detail(id)) : eng.detail(id)))
  ipcMain.handle('flow:sharedSessions', (_e, owner, archived, cursor) => eng.external.sessions(owner, archived, cursor))
  ipcMain.handle('flow:sharedTurns', (_e, owner, thread, cursor) => eng.external.sessionTurns(owner, thread, cursor))
  ipcMain.handle('flow:pickAttachments', (_e, remaining) => attachments.import([candidate], remaining))
  ipcMain.handle('flow:history', (_e, offset, archived) =>
    en ? eng.history(offset, archived).map(englishHistory) : eng.history(offset, archived),
  )
  ipcMain.handle('flow:action', async (_e, action: Action) => {
    if (action.type === 'language') {
      en = action.language === 'en'
      eng.db.set('language', action.language)
      setImmediate(() => void win.loadFile(join(assets, en ? 'index-en.html' : 'index.html')))
      return
    }
    if (action.type === 'pickDir') return scratch
    if (action.type === 'scanExternal' || action.type === 'openExternalThread') return
    const result = await eng.action(action)
    if (action.type === 'prefs') nativeTheme.themeSource = eng.db.prefs.theme
    return result
  })
  async function evalUI<T = any>(code: string): Promise<T> {
    return wc.executeJavaScript(code)
  }
  async function until(code: string) {
    const start = Date.now()
    while (!(await evalUI(code))) {
      if (Date.now() - start > 6500)
        throw Error('No match: ' + code + '\n' + (await evalUI('document.body.innerText')).slice(-750))
      await delay(60)
    }
  }
  const text = (str: string) => 'document.body.innerText.includes(' + JSON.stringify(str) + ')'
  const button = (title: string) =>
    "Array.from(document.querySelectorAll('[role=dialog] button, #root button')).reverse().find(el=>el.getBoundingClientRect().width>0 && ((el.getAttribute('aria-label')||'')===" +
    JSON.stringify(title) +
    "||el.innerText.replace(/\\u200b/g,'').trim()===" +
    JSON.stringify(title) +
    '))'
  async function click(name: string) {
    await until('!!(' + button(name) + ')')
    await evalUI('(' + button(name) + ').click()')
    await delay(215)
  }
  async function value(selector: string, value: string) {
    const tag = JSON.stringify(selector)
    await until('!!document.querySelector(' + tag + ')')
    await evalUI(
      '(()=>{const el=document.querySelector(' +
        tag +
        ");Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),'value').set.call(el," +
        JSON.stringify(value) +
        ");el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))})()",
    )
    await delay(80)
  }
  async function checkBox(label: string) {
    const q = JSON.stringify('input[aria-label="' + label + '"]')
    await until('!!document.querySelector(' + q + ')')
    await evalUI('document.querySelector(' + q + ').click()')
    await delay(85)
  }
  async function shot(name: string, width = 1280, height = 846) {
    win.setContentSize(width, height)
    await delay(295)
    const stats = await evalUI(`(()=>{
     const main=document.querySelector('main')
     const over=[...document.querySelectorAll('main,.modalBody,.modalActions,.content,.top,.taskLine,.timerEditor,.runRow,.chooser,.projectLine,.durationFields,.projectHeading,.planRow,.overviewTop,.side,.settings,.seg,.projectGrid,.taskEditor,.verification,.extStart,.extLine,.extHint,.extStatus,.extReview,.extToolbar,.extModes')]
       .filter(e=>e.clientWidth>0&&e.scrollWidth>e.clientWidth+3).map(e=>[e.className,e.clientWidth,e.scrollWidth])
     const unlabelled=[...document.querySelectorAll('button:not([aria-label])')].filter(e=>!e.innerText.replace(/\u200b/g,'').trim()&&e.offsetWidth).map(e=>e.outerHTML.slice(0,110))
     const footer=document.querySelector('.modalActions')?.getBoundingClientRect()
     const toast=document.querySelector('.MuiSnackbar-root')?.getBoundingClientRect()
     const overlap=!!(footer&&toast&&toast.top<footer.bottom&&toast.bottom>footer.top)
     const paddedEvents=[...document.querySelectorAll('.event')].filter(el=>parseFloat(getComputedStyle(el).minHeight)>100).length
     const splitDates=[...document.querySelectorAll('.multi .reset')].filter(el=>innerWidth>=1240&&el.getBoundingClientRect().height>parseFloat(getComputedStyle(el).lineHeight)*1.5).length
     return {width:innerWidth,height:innerHeight,over,unlabelled,overlap,paddedEvents,splitDates,footerVisible:!footer||footer.bottom<=innerHeight,focused:document.activeElement?.tagName}
   })()`)
    const image = await wc.capturePage()
    assert(!image.isEmpty(), 'Empty offscreen image')
    writeFileSync(join(out, name + '.png'), image.toPNG())
    shots.push({ name, ...stats })
    console.log(name, stats.width, stats.height, stats.over, stats.unlabelled)
  }
  await eng.start(false)
  await win.loadFile(join(assets, 'index.html'))
  await until(text('从一个本地项目开始'))
  if (process.env.SHIRO_EN === '1') {
    await click('English')
    await until(text('Start with a local project'))
    assert.equal(eng.db.meta('language'), 'en')
    await shot('en-first')
    await click('Add project')
    await click('Browse')
    await value('input[placeholder*=Website]', 'Sample app')
    await shot('en-project', 760, 545)
    await click('Add project')
    await until(text('No tasks in this project'))
    await click('New task')
    await value('input[placeholder*=failing]', 'Run tests')
    await value('textarea', '运行中 · 这是我的任务原文')
    await shot('en-task', 760, 545)
    await click('Save task')
    await until(text('Drag tasks'))
    await shot('en-list', 760, 545)
    assert.equal(snap().tasks[0].prompt, '运行中 · 这是我的任务原文')
    const tray = Menu.buildFromTemplate(
      trayItems(snap(), true, {
        open: (target) => wc.send('flow:tray', target),
        exit: () => {},
        act: () => {},
        run: () => {},
      }),
    )
    const stopMenu = tray.items.find((x) => x.label === 'Scheduled stop')!.submenu!
    stopMenu.items[1].click()
    await until(text('Includes all workspaces'))
    await click('Countdown')
    await shot('en-timer', 760, 545)
    await click('Set stop')
    await until(text('Pending'))
    assert.equal(snap().plans[0].scope, 'all')
    await shot('en-plans', 940, 675)
    await click('Overview')
    await shot('en-overview', 1280, 846)
    await shot('en-narrow', 760, 545)
    for (const label of ['Queue', 'External tasks', 'History', 'Settings']) {
      const item = tray.items.find((x) => x.label.startsWith(label))
      if (item) item.click()
      else await click(label)
      await until('document.querySelector("h1")?.textContent===' + JSON.stringify(label))
      await shot('en-' + label.split(' ')[0], 760, 545)
    }
    await click('简体中文')
    await until(text('调度与额度'))
    assert.equal(eng.db.meta('language'), 'zh-CN')
    assert.equal(snap().plans[0].status, 'pending')
    assert.equal(snap().tasks[0].prompt, '运行中 · 这是我的任务原文')
    await shot('zh-after-switch', 990, 700)
    eng.close()
    win.destroy()
    writeFileSync(join(out, 'report.json'), JSON.stringify({ shots, errors }, null, 2))
    assert.deepEqual(errors, [])
    assert.deepEqual(
      shots.filter((s) => s.over.length || s.unlabelled.length || !s.footerVisible).map((s) => s.name),
      [],
    )
    return
  }
  await shot('01-first-run')
  await click('添加项目')
  await until(text('完全访问允许任务'))
  await click('浏览')
  await until("document.querySelector('input[placeholder*=本机文件夹]').value.length>1")
  await value('input[placeholder*=官网]', '验收用的第一个项目')
  await shot('02-project', 910, 690)
  await click('添加项目')
  await until(text('这个项目还没有任务'))
  await click('新建任务')
  await value('input[placeholder*=修复]', '校验构建、单元测试与项目文档，检查所有报告中的错误并归档')
  await value('textarea', '仅测试表单保存，不提交给 Codex。')
  await shot('03-task', 815, 598)
  await click('保存任务')
  await until(text('拖动任务'))
  assert.equal(snap().tasks.length, 1)
  assert.equal(snap().projects[0].sandbox, 'danger-full-access')
  await shot('04-list', 760, 545)
  await click('为' + snap().tasks[0].title + '定时停止')
  await until(text('1 项任务'))
  await click('倒计时')
  await value('input[aria-label=分钟]', '0')
  await value('input[aria-label=秒]', '0')
  await click('设定停止')
  await until(text('倒计时至少'))
  await value('input[aria-label=秒]', '45')
  await click('设定停止')
  await until("!document.querySelector('[role=dialog]')")
  assert.equal(snap().plans[0].status, 'pending')
  assert.equal(snap().plans[0].taskIds[0], snap().tasks[0].id)
  await click('定时停止')
  if (await evalUI("!!document.querySelector('[role=dialog]')")) await click('取消')
  await evalUI("document.querySelector('nav button[aria-label=定时停止]').click()")
  await until(text('待触发'))
  await shot('05-countdown', 760, 545)
  await click('修改停止计划')
  await click('全部任务')
  await click('1 小时后')
  await click('保存修改')
  assert.equal(snap().plans.length, 1)
  assert.equal(snap().plans[0].scope, 'all')
  await click('撤销停止计划')
  await click('撤销计划')
  assert.equal(snap().plans[0].status, 'cancelled')
  await click('新建计划')
  await click('设定停止')
  await until(text('请至少勾选'))
  await click('取消')
  await click('设置')
  await shot('06-settings', 1001, 740)
  const task = snap().tasks[0]
  eng.catalog.pause(task.project, true)
  const queued = eng.catalog.enqueue(task.id)!
  wc.send('flow:change')
  await click('执行队列')
  await click('编辑排队提示词')
  await value('textarea', '更新这次排队提示词')
  await click('添加图片或附件')
  await until(text('queue-attachment.txt'))
  await click('保存')
  assert.equal(eng.detail(queued).run.task.prompt, '更新这次排队提示词')
  assert.equal(eng.detail(queued).run.task.attachments?.[0].name, 'queue-attachment.txt')
  await click('取消排队')
  assert.ok(!snap().runs.some((row) => row.id === queued))
  await click('撤销')
  assert.equal(eng.detail(queued).run.state, 'queued')
  await shot('06b-queue', 760, 545)
  eng.db.put('task_runs', { ...eng.detail(queued).run, state: 'completed', endedAt: Date.now() })
  wc.send('flow:change')
  await click('运行历史')
  await click('归档记录')
  await click('查看归档')
  await until(text(task.title))
  await click('从归档恢复')
  await until('!(' + text(task.title) + ')')
  await click('返回历史')
  await until(text(task.title))
  const real = process.env.FLOW_RENDER_DB
  if (real && existsSync(real)) {
    eng.close()
    const db = join(scratch, 'qa.sqlite')
    copyFileSync(real, db)
    eng = newEngine(db)
    const saved = eng.db.meta('quota')
    assert(saved && eng.db.open().length === 0)
    eng.monitor.quota = { ...saved, userHint: '本地测试账户' }
    const stopped = snap().runs.filter((r) => r.state === 'stopped')
    assert.equal(stopped.length, 3)
    wc.send('flow:change')
    await delay(240)
    await click('总览')
    await shot('07-overview', 1280, 846)
    await shot('08-small', 760, 545)
    await evalUI("document.querySelector('nav button[aria-label=定时停止]').click()")
    await until(text('计划记录'))
    await shot('09-timer-results', 1240, 1020)
    await click('新建计划')
    for (const r of stopped.slice(0, 2)) await checkBox(r.projectName + ' / ' + r.title)
    await click('倒计时')
    await until(text('2 项任务'))
    await shot('10-selected', 1220, 900)
    await shot('11-small-selected', 760, 545)
    await click('全部任务')
    await click('指定时间')
    nativeTheme.themeSource = 'dark'
    await delay(230)
    await shot('12-all-dark', 1200, 826)
    await click('取消')
    await click('运行历史')
    await shot('13-history', 1210, 840)
    await shot('14-history-narrow', 760, 545)
    await click('查看' + stopped[0].title + '的详情')
    await click('执行日志')
    await evalUI(
      "document.querySelector('.eventList').scrollTop=document.querySelector('.eventList').scrollHeight",
    )
    await shot('15-events', 1120, 794)
    await click('关闭')
    await click('总览')
    await shot('16-dark', 1110, 802)
    await shot('17-dark-rail', 1000, 690)
    await shot('18-dark-wide', 1500, 900)
  }
  nativeTheme.themeSource = 'light'
  const service = new WebSocketServer({ host: '127.0.0.1', port: 0 })
  await once(service, 'listening')
  const address = service.address()
  assert(address && typeof address !== 'string')
  const names = ['校验发布包和 Windows 兼容性', '检查移动端导航与深色主题', '汇总单元测试结果并整理文档']
  const ended = new Set<number>()
  const terminals = new Set(['1'])
  const began = Date.now() / 1000 - 250
  service.on('connection', (socket) =>
    socket.on('message', (raw) => {
      const { method, id, params: p } = JSON.parse(String(raw))
      const send = (result: any) => socket.send(JSON.stringify({ id, result }))
      const index = Number(p?.threadId)
      if (method === 'initialized') return
      if (method === 'initialize') send({ userAgent: 'local_ui' })
      else if (method === 'account/read') send({ account: { type: 'chatgpt', email: 'demo@example.invalid' } })
      else if (method === 'account/rateLimits/read')
        send({ rateLimits: { primary: { usedPercent: 95, resetsAt: Math.floor(Date.now() / 1000) + 900, windowDurationMins: 60 } } })
      else if (method === 'thread/list')
        send({ data: [
          { id: 'old', name: 'Older shared session', cwd: 'D:\\Projects\\Archive', status: { type: 'idle' }, updatedAt: began - 3600 },
          { id: '0', name: names[0], cwd: 'D:\\Projects\\Windows', status: { type: 'active' }, updatedAt: began },
        ] })
      else if (method === 'thread/loaded/list') send({ data: ['0', '1', '2'] })
      else if (method === 'thread/read')
        send({
          thread: {
            id: p.threadId,
            name: names[index],
            cwd: index === 0 ? scratch : 'D:\\Projects\\' + ['Windows', 'Website', 'Tests'][index],
            originator: index === 0 ? 'Codex 终端' : 'Codex 桌面版',
            status: { type: ended.has(index) ? 'idle' : 'active' },
          },
        })
      else if (method === 'thread/turns/list')
        send({
          data: [
            {
              id: 'session-10232ca' + index,
              status: ended.has(index) ? 'interrupted' : 'inProgress',
              startedAt: began - index * 320,
              items: [{ type: 'agentMessage', text: 'Shared history renderer proof' }],
            },
          ],
        })
      else if (method === 'thread/backgroundTerminals/list')
        send({ data: terminals.has(p.threadId) ? [{ processId: '47251', itemId: 'exec-7c3220c1' }] : [] })
      else if (method === 'thread/backgroundTerminals/terminate') {
        terminals.delete(p.threadId)
        send({ terminated: true })
      } else if (method === 'turn/interrupt') {
        ended.add(index)
        send({})
      } else throw Error('unexpected RPC ' + method)
    }),
  )
  await click('外部任务')
  await until(text('未接入的会话'))
  await shot('19-external', 1240, 828)
  await shot('20-external-small', 760, 545)
  await click('接入服务')
  await click('连接')
  await until(text('请输入 1 到 65535'))
  const gatewayPath = '/renderer-test-private-path'
  service.once('connection', (_, request) => assert.equal(request.url, gatewayPath))
  await value('input[placeholder*="4500"]', 'ws://127.0.0.1:' + address.port + gatewayPath)
  await until(`document.querySelector('input[maxlength="4096"]').type === "password"`)
  await click('连接')
  await until(text('校验发布包'))
  assert(!JSON.stringify(snap()).includes(gatewayPath))
  await click('项目与任务')
  await until(text('Codex 会话'))
  await until(text('D:\\Projects\\Windows'))
  await until(text('Older shared session'))
  const timeline = await evalUI<string[]>("Array.from(document.querySelectorAll('.sharedSessionRow strong'), el => el.textContent)")
  assert(timeline.indexOf(names[0]) < timeline.indexOf('Older shared session'))
  assert.equal(await evalUI("document.querySelectorAll('.sharedGroup').length"), 0)
  await evalUI("Array.from(document.querySelectorAll('.sharedSessionRow')).find(el=>el.querySelector('strong').textContent===" + JSON.stringify(names[0]) + ").querySelector('button').click()")
  await until(text('运行中'))
  await until("!!document.querySelector('.sharedTurn summary')")
  await evalUI("document.querySelector('.sharedTurn summary').click()")
  await until(text('Shared history renderer proof'))
  await evalUI("Array.from(document.querySelectorAll('.sharedSessionRow')).find(el=>el.querySelector('strong').textContent===" + JSON.stringify(names[0]) + ").querySelectorAll('button')[1].click()")
  await until(text('定时继续 Codex 会话'))
  await until("!!document.querySelector('[role=dialog] input.scheduledAt[type=datetime-local]')")
  await click('额度恢复后')
  await until("!document.querySelector('[role=dialog] input.scheduledAt')")
  await value('[role=dialog] textarea', 'Renderer schedule prompt')
  await click('保存调度')
  await until(text('Renderer schedule prompt'))
  assert.equal(snap().sharedSchedules[0].quotaRecovery, true)
  await click('编辑调度提示词')
  await until("document.querySelector('[role=dialog] textarea')?.value === 'Renderer schedule prompt'")
  await value('[role=dialog] textarea', 'Edited shared prompt')
  await click('保存')
  await until(text('Edited shared prompt'))
  await click('取消调度')
  await until("!document.body.innerText.includes('Edited shared prompt')")
  await until('!!document.querySelector(".MuiSnackbar-anchorOriginTopCenter")')
  assert.equal(snap().sharedSchedules.length, 0)
  await click('撤销')
  await until(text('Edited shared prompt'))
  await click('取消调度')
  await until("!document.body.innerText.includes('Edited shared prompt')")
  await click('停止')
  await until(text('只中断选中的执行，保留会话和历史。'))
  await click('取消')
  await click('外部任务')
  await checkBox('选择 ' + names[0])
  await checkBox('选择 ' + names[1])
  await checkBox('同时结束终端 47251')
  await shot('21-live-small', 760, 545)
  await shot('22-live', 1280, 920)
  await click('定时停止所选')
  await click('倒计时')
  await value('input[aria-label=分钟]', '0')
  await value('input[aria-label=秒]', '5')
  await shot('23-external-timer', 1080, 832)
  await click('设定停止')
  await until(text('条计划待触发'))
  const plan = () => snap().plans.find((p) => p.external)!
  assert.equal(plan().external?.targets.length, 2)
  assert.equal(plan().taskIds.length, 0)
  assert.equal(plan().pause, false)
  assert.equal(plan().external?.targets[1].terminals?.length, 1)
  if (plan().when > Date.now()) await delay(plan().when - Date.now() + 20)
  eng.deadlines()
  await until(text('已中断 2 项'))
  assert.deepEqual([...ended].sort(), [0, 1])
  assert.equal(terminals.size, 0)
  await click('定时停止全部外部任务')
  await until(text('全部外部任务'))
  await shot('24-ext-all', 760, 545)
  await click('设定停止')
  await until(text('条计划待触发'))
  assert.ok(snap().plans.some((p) => p.external?.all && p.scope === 'selected' && !p.taskIds.length))
  await click('停止')
  await click('确认停止')
  await until(text('当前没有可控制的执行'))
  assert.equal(ended.size, 3)
  nativeTheme.themeSource = 'dark'
  await evalUI("document.querySelector('nav button[aria-label=定时停止]').click()")
  await until(text('外部执行明细'))
  await evalUI("document.querySelectorAll('.extDetails').forEach(el=>el.open=true)")
  await shot('25-results', 1230, 950)
  await click('新建计划')
  await click('全部任务')
  await checkBox('同时停止全部外部任务')
  await shot('26-mixed', 1020, 846)
  await click('设定停止')
  assert.ok(snap().plans.some((p) => p.external?.all && p.scope === 'all'))
  await click('外部任务')
  await click('断开连接')
  await until(text('依赖本次连接'))
  await click('断开连接')
  await until(text('联动终端'))
  assert(!snap().external.owner)
  await shot('27-disconnected', 1001, 705)
  autoAddress = 'ws://127.0.0.1:' + address.port + gatewayPath
  await click('一键接入')
  await until(text('断开连接'))
  assert(snap().external.owner)
  service.close()
  eng.close()
  win.destroy()
  writeFileSync(join(out, 'report.json'), JSON.stringify({ shots, errors }, null, 2))
  assert.equal(errors.length, 0)
  assert(
    shots.every((s) => !s.over.length && s.footerVisible && !s.unlabelled.length),
    'A component overflows or lacks a name',
  )
  assert.deepEqual(
    shots.filter((s) => s.overlap || s.paddedEvents || s.splitDates).map((s) => s.name),
    [],
    'An alert covers controls or a log entry/date wraps incorrectly',
  )
}
go().then(
  () => {
    console.log('UI verification passed')
    app.exit(0)
  },
  (err) => {
    console.error(err)
    app.exit(1)
  },
)
