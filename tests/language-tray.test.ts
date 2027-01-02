import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fixture } from './fixture'
import { preferredLanguage, englishSnapshot, englishDetails, systemEnglish } from '../src/main/presentation'
import { trayItems } from '../src/main/tray'
import type { MenuItemConstructorOptions as MenuItem } from 'electron'
test('language priority is remembered choice, installer, then OS', () => {
  assert.equal(preferredLanguage('zh-CN', 'en', 'en-US'), 'zh-CN')
  assert.equal(preferredLanguage(undefined, 'en', 'zh-CN'), 'en')
  assert.equal(preferredLanguage(undefined, '', 'zh-CN'), 'zh-CN')
  assert.equal(preferredLanguage(undefined, '', 'en-US'), 'en')
})
test('display translations leave task titles, prompts and output untouched', () => {
  const f = fixture()
  try {
    const title = '任务已完成',
      id = f.task(f.project('已停止'), title, { prompt: '执行队列' })
    const run = f.cat.enqueue(id)!
    const source = f.engine.snapshot()
    const en = englishSnapshot(source)
    assert.equal(en.runs[0].reason, 'Waiting for scheduling')
    assert.equal(source.runs[0].reason, '等待调度')
    assert.equal(en.runs[0].title, title)
    assert.equal(en.runs[0].projectName, '已停止')
    assert.equal(en.tasks[0].prompt, '执行队列')
    const details = f.engine.detail(run)
    details.events.push({ message: title, kind: 'output', time: 1 })
    details.run.response = title
    assert.equal(englishDetails(details).events.at(-1)?.message, title)
    assert.equal(englishDetails(details).run.response, title)
    assert.equal(systemEnglish('执行命令 · echo 已停止'), 'Running command · echo 已停止')
  } finally {
    f.close()
  }
})
test('tray action identifies the exact task, avoids duplicates, and only opens the stop editor', () => {
  const f = fixture(),
    actions: unknown[] = []
  const menu = () =>
    trayItems(f.engine.snapshot(), true, {
      open: (t) => actions.push(t),
      exit: () => {},
      act: (a) => actions.push(a),
      run: (id) => actions.push(id),
    })
  const child = (parent: MenuItem) => parent.submenu as MenuItem[]
  const click = (item: MenuItem) => item.click?.(null!, null!, null!)
  try {
    const id = f.task(f.project('A & B'), 'One & two')
    const project = child(menu()[2]).find((m) => m.label === 'A && B')!
    click(child(project)[0])
    assert.deepEqual(actions, [id])
    f.cat.enqueue(id)
    const task = child(child(menu()[2]).find((m) => m.label === 'A && B')!)[0]
    assert.equal(task.enabled, false)
    click(child(child(menu()[3]).at(-1)!)[0])
    click(child(menu()[3])[1])
    assert.deepEqual(actions.slice(1), [
      { page: 'timers', create: true, id },
      { page: 'timers', create: true, all: true },
    ])
    assert.equal(f.engine.snapshot().plans.length, 0)
  } finally {
    f.close()
  }
})
