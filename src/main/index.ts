import { productName, applicationId } from '../common/brand'
import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeTheme,
  Notification,
  powerMonitor,
  Tray,
  session,
  screen,
  shell,
} from 'electron'
import { mkdirSync, appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { AttachmentStore } from './attachments'
import { Store } from './store'
import { Engine } from './engine'
import { AutoCodex } from './auto-codex'
import { openLink } from './link'
import { AppServer } from './rpc'
import { errorText } from './quota'
import type { Action, Language, TrayTarget } from '../common/types'
import { trayItems } from './tray'
import {
  preferredLanguage,
  englishDetails,
  englishSnapshot,
  englishHistory,
  englishNotice,
  phrase,
  systemEnglish,
} from './presentation'

app.setName(productName)
const installFile = join(process.resourcesPath, 'installation.lang')
const installed = app.isPackaged && existsSync(installFile)
const home = !app.isPackaged
  ? join(__dirname, '..', '.tmp', 'FlowData')
  : installed
    ? join(process.env.LOCALAPPDATA || app.getPath('appData'), 'ShiroCue', 'FlowData')
    : join(dirname(process.execPath), 'FlowData')
const logs = join(home, 'diagnostics')
const profile = join(home, 'window')
mkdirSync(logs, { recursive: true })
mkdirSync(profile, { recursive: true })
app.setPath('userData', home)
app.setPath('sessionData', profile)
app.setPath('crashDumps', join(home, 'crashes'))
app.setAppLogsPath(logs)
app.setAppUserModelId(applicationId)
let language: Language = installed && readFileSync(installFile, 'utf8').trim() === 'en' ? 'en' : 'zh-CN'
const autoCodex = new AutoCodex(app.getPath('home'))
const attachments = new AttachmentStore(join(home, 'attachments'))
const english = () => language === 'en'
const titleText = () => (english() ? 'ShiroCue' : productName)
const t = (s: string) => (english() ? phrase(s) : s)
const entry = () => join(__dirname, english() ? 'index-en.html' : 'index.html')
let trayReady = false,
  pendingTarget: TrayTarget | undefined
const icon = join(__dirname, 'icon.png')
const appIcon = join(app.isPackaged ? process.resourcesPath : __dirname, 'icon.ico')
let win: BrowserWindow | undefined, tray: Tray | undefined
let engine: Engine
let quitting = false,
  asking = false,
  hiddenHint = false
let pending: NodeJS.Timeout | undefined
let lastTray = ''
function log(error: unknown) {
  try {
    appendFileSync(join(logs, 'flow.log'), new Date().toISOString() + ' ' + errorText(error) + '\n')
  } catch {}
}
function publish() {
  if (pending || quitting) return
  pending = setTimeout(() => {
    pending = undefined
    if (quitting) return
    if (win && !win.isDestroyed() && win.isVisible() && !win.isMinimized()) win.webContents.send('flow:change')
    updateTray()
  }, 90)
}
function colors() {
  const dark = nativeTheme.shouldUseDarkColors
  return { color: dark ? '#191a24' : '#f4f5fb', symbolColor: dark ? '#e5e5f5' : '#252639', height: 40 }
}
function show() {
  if (quitting) return
  if (!win || win.isDestroyed()) {
    createWindow()
    return
  }
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  publish()
}
function notify(title: string, body: string) {
  if (!Notification.isSupported() || quitting) return
  try {
    const n = new Notification({
      title: titleText() + ' · ' + t(title),
      body: (english() ? englishNotice(title, body) : body).slice(0, 130),
      icon,
      silent: true,
    })
    n.on('click', show)
    n.show()
  } catch (e) {
    log(e)
  }
}
function updateTray() {
  if (!tray || !engine || quitting) return
  const { paused } = engine.db.prefs
  const count = engine.running.length
  const outside = engine.external.count
  const next = engine.db
    .all('stop_plans')
    .filter((p) => p.status === 'pending')
    .sort((a, b) => a.when - b.when)[0]
  const key = [language, paused, count, outside, next?.when].join('/')
  if (key === lastTray) return
  lastTray = key
  const label = paused ? t('自动调度已暂停') : count ? count + t(' 项运行中') : t('自动调度已开启')
  const stopText = next ? t('定时停止 · ') + new Date(next.when).toLocaleString(language) : ''
  tray.setToolTip(
    titleText() +
      ' · ' +
      label +
      (outside ? t('\n已接入的外部任务 · ') + outside + (english() ? '' : ' 项') : '') +
      (next ? '\n' + stopText : ''),
  )
}
function deliverTarget() {
  if (trayReady && pendingTarget && win && !win.isDestroyed()) {
    win.webContents.send('flow:tray', pendingTarget)
    pendingTarget = undefined
  }
}
function openFromTray(target?: TrayTarget) {
  if (quitting) return
  show()
  pendingTarget = target
  deliverTarget()
}
async function trayAction(action: Action, taskTitle?: string) {
  try {
    await engine.action(action)
    if (taskTitle && engine.db.prefs.notify) notify('已加入执行队列', taskTitle)
    if (action.type === 'refresh' && engine.db.prefs.notify) notify('额度检查', engine.monitor.quota.note)
  } catch (e) {
    log(e)
    notify('任务调度', errorText(e))
  }
}
function popupTray() {
  if (!tray || quitting || !engine) return
  const items = trayItems(engine.snapshot(), english(), {
    open: openFromTray,
    exit: () => void requestExit(),
    act: (action) => void trayAction(action),
    run: (id, revision, projectId, folder) => {
      const task = engine.db.get('tasks', id),
        project = engine.db.get('projects', projectId)
      if (
        !task ||
        task.revision !== revision ||
        task.project !== projectId ||
        !project ||
        project.path !== folder ||
        project.paused
      ) {
        notify('任务调度', '记录已变更，请刷新后重试。')
        return
      }
      void trayAction({ type: 'enqueue', id }, task.title)
    },
  })
  tray.popUpContextMenu(Menu.buildFromTemplate(items))
}
async function requestExit() {
  if (asking || quitting) return
  asking = true
  try {
    const count = engine.running.length
    const plans = engine.db.all('stop_plans').filter((p) => p.status === 'pending').length
    if (count || plans || autoCodex.running) {
      show()
      const result = await dialog.showMessageBox(win!, {
        type: 'warning',
        buttons: [t('留在后台'), t('退出应用')],
        defaultId: 0,
        cancelId: 0,
        title: titleText(),
        message: t('确定退出白铃？'),
        detail:
          (count ? t('将请求停止正在执行的 ') + count + t(' 项任务。\n') : '') +
          (plans
            ? (english() ? 'Pending schedules: ' : '还有 ') +
              plans +
              t(' 条停止计划。退出期间无法按时触发，下次启动时会先处理过期计划。\n')
            : '') +
          (engine.db.all('stop_plans').some((p) => p.status === 'pending' && p.external)
            ? t('外部计划将失去当前连接，需要重新设置。\n')
            : '') +
          (autoCodex.running ? t('白铃启动的 Codex 服务会随应用退出，相关执行可能中断。\n') : '') +
          t('关闭窗口可以在托盘继续运行。'),
      })
      if (result.response !== 1) {
        win?.hide()
        return
      }
    }
    quitting = true
    await engine.shutdown()
    tray?.destroy()
    app.quit()
  } catch (e) {
    log(e)
    quitting = false
    show()
  } finally {
    asking = false
  }
}
function createWindow() {
  const area = screen.getPrimaryDisplay().workAreaSize
  const w = new BrowserWindow({
    title: titleText(),
    width: Math.min(1280, area.width),
    height: Math.min(846, area.height),
    minWidth: 760,
    minHeight: 545,
    show: false,
    backgroundColor: colors().color,
    icon: appIcon,
    titleBarStyle: 'hidden',
    titleBarOverlay: colors(),
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      webviewTag: false,
      devTools: !app.isPackaged,
      spellcheck: false,
    },
  })
  win = w
  trayReady = false
  if (app.isPackaged && process.platform === 'win32')
    w.setAppDetails({
      appId: applicationId,
      appIconPath: process.execPath,
      appIconIndex: 0,
      relaunchCommand: '"' + process.execPath + '"',
      relaunchDisplayName: titleText(),
    })
  w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  w.webContents.on('will-navigate', (event) => event.preventDefault())
  w.webContents.on('will-attach-webview', (event) => event.preventDefault())
  w.webContents.on('render-process-gone', (_e, details) => {
    log('界面进程退出 ' + details.reason)
    if (!quitting && !w.isDestroyed()) w.reload()
  })
  w.once('ready-to-show', () => {
    if (!process.argv.includes('--tray')) w.show()
  })
  w.on('show', publish)
  w.on('restore', publish)
  w.on('close', (e) => {
    if (!quitting) {
      e.preventDefault()
      w.hide()
      if (!hiddenHint && engine.db.prefs.notify) {
        hiddenHint = true
        notify('正在后台运行', '点击托盘图标可以重新打开，定时停止仍会生效。')
      }
    }
  })
  w.on('closed', () => {
    if (win === w) win = undefined
  })
  void w.loadFile(entry()).catch(log)
}
function register() {
  const trusted = (ev: Electron.IpcMainInvokeEvent | Electron.IpcMainEvent) =>
    !!win &&
    !win.isDestroyed() &&
    ev.sender === win.webContents &&
    ev.senderFrame === win.webContents.mainFrame &&
    ev.senderFrame.url === pathToFileURL(entry()).href
  ipcMain.on('flow:trayReady', (ev) => {
    if (!trusted(ev)) return
    trayReady = true
    deliverTarget()
  })
  function handle(name: string, fn: (...args: any[]) => unknown) {
    ipcMain.handle('flow:' + name, async (ev, ...args) => {
      if (!trusted(ev)) throw Error(t('拒绝未知窗口的请求。'))
      try {
        return await fn(...args)
      } catch (e) {
        if (english()) throw Error(systemEnglish(errorText(e)))
        throw e
      }
    })
  }
  handle('sharedSessions', (owner, archived, cursor) => engine.external.sessions(owner, archived, cursor))
  handle('sharedTurns', (owner, thread, cursor) => engine.external.sessionTurns(owner, thread, cursor))
  handle('snapshot', () => (english() ? englishSnapshot(engine.snapshot()) : engine.snapshot()))
  handle('detail', (runId: string) => (english() ? englishDetails(engine.detail(runId)) : engine.detail(runId)))
  handle('history', (offset: number, archived?: boolean) =>
    english() ? engine.history(offset, archived).map(englishHistory) : engine.history(offset, archived),
  )
  handle('pickAttachments', async (remaining: number) => {
    if (!Number.isInteger(remaining) || remaining < 1 || remaining > 8) throw Error('附件数量无效。')
    const result = await dialog.showOpenDialog(win!, {
      title: t('选择图片和附件'),
      properties: ['openFile', 'multiSelections'],
    })
    return result.canceled ? [] : attachments.import(result.filePaths, remaining)
  })
  handle('action', async (a: Action) => {
    if (a?.type === 'language') {
      if (a.language !== 'zh-CN' && a.language !== 'en') throw Error('Invalid language')
      if (language === a.language) return
      engine.db.set('language', a.language)
      language = a.language
      trayReady = false
      updateTray()
      setImmediate(() => {
        if (win && !win.isDestroyed() && !quitting) void win.loadFile(entry()).catch(log)
      })
      return
    }
    if (a?.type === 'agreement') {
      const root = app.isPackaged ? dirname(process.execPath) : join(__dirname, '..')
      const error = await shell.openPath(join(root, 'agreements', 'Agreement.' + language + '.txt'))
      if (error) throw Error(error)
      return
    }
    if (a?.type === 'openExternalThread') {
      if (
        !/^[a-f0-9-]{36}$/i.test(a.threadId) ||
        !engine.external.state.candidates.some((t) => t.threadId === a.threadId)
      )
        throw Error('记录已变更，请刷新后重试。')
      await shell.openExternal('codex://threads/' + a.threadId)
      return
    }
    if (a?.type === 'pickDir') {
      const result = await dialog.showOpenDialog(win!, {
        title: t('选择项目文件夹'),
        properties: ['openDirectory'],
      })
      return result.canceled ? undefined : result.filePaths[0]
    }
    if (a?.type === 'exit') {
      void requestExit()
      return
    }
    const result = await engine.action(a)
    if (a?.type === 'prefs') nativeTheme.themeSource = engine.db.prefs.theme
    return result
  })
}
if (!app.requestSingleInstanceLock() || process.argv.includes('--exit-for-update')) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => {
    if (!engine) return
    if (argv.includes('--exit-for-update')) void requestExit()
    else show()
  })
  app.on('will-quit', () => autoCodex.close())
  app.on('before-quit', (e) => {
    if (!quitting && engine) {
      e.preventDefault()
      void requestExit()
    }
  })
  app.on('window-all-closed', () => {})
  app
    .whenReady()
    .then(() => {
      Menu.setApplicationMenu(null)
      session.defaultSession.setPermissionRequestHandler((_w, _p, cb) => cb(false))
      session.defaultSession.setPermissionCheckHandler(() => false)
      const db = new Store(join(home, 'flow.sqlite'))
      language = preferredLanguage(db.meta('language'), installed ? language : '', app.getLocale())
      const runner = join(app.isPackaged ? process.resourcesPath : __dirname, 'ShiroCueJob.exe')
      engine = new Engine(db, new AppServer(logs, runner), {
        changed: publish,
        notify,
        fail: log,
        autoConnect: () => autoCodex.endpoint(),
        rememberEndpoint: (endpoint) => autoCodex.remember(endpoint),
        link: async (target) => {
          let cwd = app.getPath('home')
          if (target === 'terminal') {
            const folder = await dialog.showOpenDialog(win!, {
              title: t('选择终端工作目录'),
              properties: ['openDirectory'],
            })
            if (folder.canceled || !folder.filePaths[0]) throw Error('已取消选择目录。')
            cwd = folder.filePaths[0]
          }
          return openLink(
            join(app.isPackaged ? process.resourcesPath : __dirname, 'ShiroCueLink.cjs'),
            target,
            cwd,
          )
        },
        launch: (enabled) => {
          if (!app.isPackaged) throw Error('请使用打包版设置登录启动。')
          app.setLoginItemSettings({
            openAtLogin: enabled,
            path: process.execPath,
            args: ['--tray'],
            name: productName,
          })
        },
      }, Date.now, attachments)
      nativeTheme.themeSource = db.prefs.theme
      nativeTheme.on('updated', () => {
        if (win && !win.isDestroyed()) win.setTitleBarOverlay(colors())
      })
      register()
      tray = new Tray(appIcon)
      tray.on('click', show)
      tray.on('right-click', popupTray)
      updateTray()
      createWindow()
      powerMonitor.on('suspend', () => {
        if (!quitting) engine.monitor.invalidate('电脑即将休眠')
      })
      powerMonitor.on('resume', () => {
        if (!quitting) void engine.wake().catch(log)
      })
      powerMonitor.on('unlock-screen', () => {
        if (!quitting) void engine.wake().catch(log)
      })
      void engine.start().catch(log)
    })
    .catch((e) => {
      log(e)
      dialog.showErrorBox(
        t('无法启动 ') + titleText(),
        (english() ? systemEnglish(errorText(e)) : errorText(e)) + t('\n请确认程序目录可写，且已完整解压。'),
      )
      quitting = true
      app.quit()
    })
}
