import { readFile } from 'node:fs/promises'
import { randomBytes, randomUUID } from 'node:crypto'
import { chromium, expect, test } from '@playwright/test'
import { verifyWorkbenchLayout, workbenchSampleTitles } from './workbenchLayout.js'

const backend = process.env.COPAGE_E2E_BACKEND_ORIGIN
const fresh = () => randomBytes(6).toString('hex')
const editor = page => page.getByRole('textbox', { name: '文档正文' })
const saved = page => page.locator('.editor-save-status')
const title = page => page.getByRole('heading', { level: 1 })

async function createAccount(request, nickname) {
  const username = 'e2e' + fresh()
  const password = `CopageFixture-${randomBytes(20).toString('hex')}-Aa9!`
  const reply = await request.post(`${backend}/api/auth/register`, { data: { username, password, nickname: nickname ?? username } })
  expect(reply.status()).toBe(200)
  expect((await reply.json()).code).toBe(0)
  return { username, password }
}

async function login(page, { username, password }) {
  await page.goto('/login')
  await page.getByLabel('用户名').fill(username)
  await page.getByLabel('密码', { exact: true }).fill(password)
  await page.getByRole('button', { name: /^登\s*录$/ }).click()
  await expect(page).toHaveURL(/\/home$/)
  await expect(page.getByRole('navigation', { name: '应用导航' })).toBeVisible()
}

async function createDocument(page) {
  await page.getByRole('link', { name: '我的文档' }).click()
  await page.getByRole('button', { name: /新建文档$/ }).click()
  await expect(page).toHaveURL(/\/docs\/\d+(\?|$)/)
  const id = Number(new URL(page.url()).pathname.split('/').at(-1))
  expect(Number.isSafeInteger(id) && id > 0).toBe(true)
  await expect(saved(page)).toHaveText('所有修改已保存')
  return id
}

async function createProject(page, request, name, description = '') {
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const reply = await request.post(`${backend}/api/projects`, {
    headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() },
    data: { name, description, groupId: 0 },
  })
  expect(reply.status()).toBe(200)
  const project = await reply.json()
  expect(project.code).toBe(0)
  return project.data.id
}

async function tool(page, label) {
  await page.getByRole('button', { name: '更多文档操作' }).click()
  await page.getByRole('menuitem', { name: label, exact: true }).click()
}

async function rename(page, nextTitle) {
  await tool(page, '重命名')
  const dialog = page.getByRole('dialog', { name: '重命名文档' })
  await dialog.getByRole('textbox', { name: '文档标题' }).fill(nextTitle)
  await dialog.getByRole('button', { name: /^确\s*定$/ }).click()
  await expect(dialog).toBeHidden()
  await expect(title(page)).toHaveText(nextTitle)
}

async function append(page, text, { acknowledge = true } = {}) {
  await editor(page).click()
  await page.keyboard.press('End')
  await page.keyboard.insertText(text)
  await expect(editor(page)).toContainText(text.trim())
  if (acknowledge) await expect(saved(page)).toHaveText('所有修改已保存')
}

async function grantEditor(page, request, documentId, username) {
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const reply = await request.post(`${backend}/api/doc/${documentId}/collaborators`, {
    headers: { Authorization: `Bearer ${token}` }, data: { username, permission: 2 },
  })
  expect(reply.status()).toBe(200)
  expect((await reply.json()).code).toBe(0)
}

async function verifyAccountFeedback(page, { width, username, password }, testInfo) {
  await page.goto('/account')
  const nickname = page.getByRole('textbox', { name: /昵称/ })
  const saveNickname = page.getByRole('button', { name: /保存昵称/ })
  const updatePassword = page.getByRole('button', { name: /更新密码/ })
  const newNickname = '校刊校对 ' + width
  await nickname.fill(newNickname)
  const activeNicknameControl = width === 320 ? nickname : saveNickname
  const nicknameReply = Promise.withResolvers()
  let nicknameRequests = 0
  await page.route(url => url.pathname === '/api/account/me', async route => {
    if (route.request().method() !== 'PUT') return route.continue()
    nicknameRequests += 1
    await nicknameReply.promise
    await route.fulfill({ status: 503, json: { code: 503 } })
  })
  try {
    await activeNicknameControl.press('Enter')
    await expect(saveNickname).toHaveText('正在保存昵称…')
    await expect(saveNickname).toHaveAttribute('aria-busy', 'true')
    await expect(saveNickname).toHaveClass(/ant-btn-loading/)
    await expect(saveNickname).toBeInViewport({ ratio: 1 })
    await expect(updatePassword).toBeDisabled()
    await expect(updatePassword).not.toHaveClass(/ant-btn-loading/)
    await expect(activeNicknameControl).toBeFocused()
    await expect(nickname).toHaveAttribute('readonly', '')
    await page.keyboard.press('Enter')
  } finally {
    nicknameReply.resolve()
    await page.unrouteAll({ behavior: 'wait' })
  }
  await expect(page.getByRole('alert')).toContainText('昵称保存结果未确认')
  expect(nicknameRequests).toBe(1)
  await expect(nickname).toHaveValue(newNickname)
  await expect(activeNicknameControl).toBeFocused()
  await page.screenshot({ path: testInfo.outputPath(`account-save-error-${width}.png`), animations: 'disabled' })
  await page.keyboard.press('Enter')
  await expect(page.getByText(/昵称已保存/)).toBeVisible()
  await expect(activeNicknameControl).toBeFocused()
  await page.reload()
  await expect(nickname).toHaveValue(newNickname)

  const newPassword = `CopageReset-${randomBytes(18).toString('hex')}-Aa9!`
  const confirmPassword = page.getByLabel(/^\*?\s*确认新密码$/)
  await page.getByLabel(/^\*?\s*原密码$/).fill(password)
  await page.getByLabel(/^\*?\s*新密码$/).fill(newPassword)
  await confirmPassword.fill(newPassword)
  const activePasswordControl = width === 320 ? confirmPassword : updatePassword
  const passwordReply = Promise.withResolvers()
  let passwordRequests = 0
  await page.route(url => url.pathname === '/api/account/password', async route => {
    passwordRequests += 1
    await passwordReply.promise
    await route.continue()
  })
  try {
    await activePasswordControl.press('Enter')
    await expect(updatePassword).toHaveText('正在更新密码…')
    await expect(updatePassword).toHaveAttribute('aria-busy', 'true')
    await expect(updatePassword).toHaveClass(/ant-btn-loading/)
    await expect(updatePassword).toBeInViewport({ ratio: 1 })
    await expect(saveNickname).toBeDisabled()
    await expect(saveNickname).not.toHaveClass(/ant-btn-loading/)
    await expect(activePasswordControl).toBeFocused()
    await expect(activePasswordControl).toBeInViewport({ ratio: 1 })
    await page.screenshot({ path: testInfo.outputPath(`account-password-pending-${width}.png`), animations: 'disabled' })
    await page.keyboard.press('Enter')
  } finally {
    passwordReply.resolve()
    await page.unrouteAll({ behavior: 'wait' })
  }
  await expect(page).toHaveURL(/\/login$/)
  await expect(page.getByText(/密码已更新，请用新密码重新登录/)).toBeVisible()
  expect(passwordRequests).toBe(1)
  await page.getByLabel('用户名').fill(username)
  await page.getByLabel('密码', { exact: true }).fill(newPassword)
  await page.getByRole('button', { name: /^登\s*录$/ }).click()
  await expect(page).toHaveURL(/\/account$/)
  await expect(nickname).toHaveValue(newNickname)
}

test('registration leads to the login password and protected routes still require an account', async ({ page }, testInfo) => {
  const register = url => url.pathname === '/api/auth/register'
  const usernameField = page.getByLabel('用户名')
  const passwordField = page.getByLabel('密码', { exact: true })
  const confirmation = page.getByLabel('确认密码', { exact: true })
  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.goto(`/login?registration-check=${width}`)
    const username = 'e2e' + fresh()
    const password = `CopageFixture-${randomBytes(20).toString('hex')}-Aa9!`
    await page.getByRole('button', { name: '没有账号？注册' }).press('Enter')
    await usernameField.fill(username)
    await passwordField.fill(password)
    await confirmation.fill(password)

    const rejected = Promise.withResolvers()
    await page.route(register, async route => {
      await rejected.promise
      await route.fulfill({ status: 400, json: { code: 400, message: '用户名已被使用' } })
    }, { times: 1 })
    try {
      await confirmation.press('Enter')
      await expect(usernameField).toBeDisabled()
      await expect(page.getByRole('button', { name: '注册账号' })).toBeVisible()
    } finally {
      rejected.resolve()
    }
    await expect(page.getByRole('alert').filter({ hasText: '用户名已被使用' })).toBeVisible()
    await expect(confirmation).toBeEnabled()
    await expect(usernameField).toHaveValue(username)
    await expect(page.getByText('注册成功，请用新账号登录')).toHaveCount(0)

    const reply = page.waitForResponse(response => register(new URL(response.url())))
    await confirmation.press('Enter')
    expect((await reply).ok()).toBe(true)
    await expect(page.getByText('注册成功，请用新账号登录')).toBeVisible()
    await expect(usernameField).toHaveValue(username)
    await expect(passwordField).toBeEmpty()
    await expect(passwordField).toBeFocused()
    await expect(passwordField).toBeInViewport({ ratio: 1 })
    await expect(passwordField.locator('..')).toHaveCSS('outline-style', 'solid')
    await page.screenshot({ path: testInfo.outputPath(`register-after-${width}.png`) })
    await page.keyboard.insertText(password)
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/home$/)
    await test.step('account forms show only their own progress and keep focus', async () => {
      await verifyAccountFeedback(page, { width, username, password }, testInfo)
    })
    await page.getByRole('button', { name: '退出账号' }).click()
    await expect(page).toHaveURL(/\/login(?:\?|$)/)
  }
  await page.goto('/docs')
  await expect(page).toHaveURL(/\/login(?:\?|$)/)
  await expect(page.getByLabel('用户名')).toBeVisible()
  await expect(page.getByRole('group', { name: '本地演示账号' })).toHaveCount(0)
})

test('a denied shared document shows the active account and opens after permission is granted', async ({ page, browser, request }) => {
  await login(page, await createAccount(request))
  const reader = await createAccount(request)
  const readerContext = await browser.newContext({ baseURL: new URL(page.url()).origin })
  try {
    const peer = await readerContext.newPage()
    const connection = peer.locator('.editor-save-state .ant-tag')
    let syncHold
    await peer.routeWebSocket('**/ws/collab', socket => {
      const server = socket.connectToServer()
      server.onMessage(async frame => {
        if (syncHold && JSON.parse(frame).type === 'sync') {
          const hold = syncHold
          hold.arrived.resolve()
          await hold.release.promise
        }
        socket.send(frame)
      })
    })
    async function verifyReadOnlySync(trigger) {
      const hold = { arrived: Promise.withResolvers(), release: Promise.withResolvers() }
      syncHold = hold
      try {
        await trigger()
        await hold.arrived.promise
        await expect(saved(peer)).toHaveText('只读 · 等待同步')
        await expect(editor(peer)).toHaveAttribute('aria-readonly', 'true')
        await expect(connection).toHaveText('同步中')
      } finally {
        syncHold = null
        hold.release.resolve()
      }
    }
    await login(peer, reader)
    const token = await page.evaluate(() => localStorage.getItem('collab-token'))
    for (const width of [1280, 320]) {
      await page.goto('/home')
      const docId = await createDocument(page)
      await append(page, 'Shared document content')
      await peer.setViewportSize({ width, height: width === 320 ? 640 : 850 })
      await peer.goto(`/docs/${docId}`)
      const recovery = peer.getByRole('region', { name: '当前账号没有访问权限' })
      await expect(recovery.getByRole('alert')).toContainText(reader.username)
      await expect(editor(peer)).toBeHidden()
      const retry = recovery.getByRole('button', { name: '重试加载' })
      await expect(retry).toBeInViewport({ ratio: 1 })

      const grant = await request.post(`${backend}/api/doc/${docId}/collaborators`, {
        headers: { Authorization: `Bearer ${token}` }, data: { username: reader.username, permission: 1 },
      })
      expect((await grant.json()).code).toBe(0)
      await verifyReadOnlySync(() => retry.press('Enter'))
      await expect(recovery).toBeHidden()
      await expect(editor(peer)).toHaveText('Shared document content')
      await expect(editor(peer)).toHaveAttribute('aria-readonly', 'true')
      await expect(saved(peer)).toHaveText('只读 · 内容已同步')
      await readerContext.setOffline(true)
      await expect(saved(peer)).toHaveText('只读 · 等待同步')
      await expect(connection).toHaveText('已离线')
      await expect(peer.locator('.editor-save-copy')).toHaveText('只读 · 等待同步')
      await expect(editor(peer)).toHaveAttribute('aria-readonly', 'true')
      await expect(editor(peer)).toHaveAttribute('aria-placeholder', '正文当前只读')
      await verifyReadOnlySync(() => readerContext.setOffline(false))
      await expect(saved(peer)).toHaveText('只读 · 内容已同步')
      const openFind = peer.getByRole('button', { name: '文档内查找', exact: true })
      await openFind.press('Enter')
      const find = peer.getByRole('region', { name: '文档内查找', exact: true })
      const query = find.getByRole('textbox', { name: '查找本文文字' })
      await expect(query).toBeFocused()
      await query.fill('Shared')
      await expect(find.getByRole('status')).toHaveText('1 / 1')
      await expect(find.getByRole('button', { name: '替换', exact: true })).toHaveCount(0)
      await query.press('Escape')
      await expect(find).toBeHidden()
      await expect(openFind).toBeFocused()
      await peer.goto('/docs?scope=shared')
      const shared = peer.locator(`[data-document-id="${docId}"]`)
      const row = peer.locator('.ant-list-item').filter({ has: shared })
      await row.getByRole('button', { name: /^更多操作：/ }).press('Enter')
      await expect(peer.getByRole('menuitem', { name: '创建副本' })).toBeVisible()
      await expect(peer.getByRole('menuitem', { name: '移入回收站' })).toHaveCount(0)
    }
  } finally {
    await readerContext.close()
  }
})

test('opening a document separates the reading state from saving and keeps retry focus', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const id = await createDocument(page)
  await rename(page, '校刊活动记录')
  await append(page, '这是已保存的正文')
  const route = `**/api/doc/${id}`
  const content = page.getByRole('main', { name: '文档内容' })
  const canvas = content.locator('.editor-canvas')
  const status = content.getByRole('status')
  const retry = content.getByRole('button', { name: '重试加载' })
  const more = page.getByRole('button', { name: '更多文档操作' })

  for (const [width, height] of [[1280, 850], [320, 480]]) {
    await page.setViewportSize({ width, height })
    let fail
    const firstRead = new Promise(resolve => { fail = resolve })
    await page.route(route, async request => {
      await firstRead
      await request.fulfill({ status: 503, json: { code: 503, message: '文档暂不可用' } })
    }, { times: 1 })
    try {
      await page.goto(`/docs/${id}`)
      await expect(status).toHaveText('正在读取正文…')
      await expect(canvas).toBeVisible()
      await expect(canvas).toHaveAttribute('aria-busy', 'true')
      await expect(editor(page)).toBeHidden()
      await expect(saved(page)).toHaveCount(0)
    } finally {
      fail()
    }
    await expect(content.getByRole('alert')).toBeVisible()
    await expect(canvas).toBeHidden()
    let release
    const realRead = new Promise(resolve => { release = resolve })
    await page.route(route, async request => {
      await realRead
      await request.continue()
    }, { times: 1 })
    try {
      await retry.press('Enter')
      await expect(content).toBeFocused()
      await expect(status).toHaveText('正在读取正文…')
      await expect(editor(page)).toBeHidden()
      if (width === 320) await more.focus()
    } finally {
      release()
    }
    await expect(editor(page)).toHaveText('这是已保存的正文')
    await expect(saved(page)).toHaveText('所有修改已保存')
    await expect(canvas).toHaveAttribute('aria-busy', 'false')
    await expect(width === 320 ? more : content).toBeFocused()
  }
  await append(page, '并继续写作')
})

test('workspace navigation keeps keyboard access and recovers from a missing page resource', async ({ page, request }, testInfo) => {
  await page.setViewportSize({ width: 320, height: 850 })
  await login(page, await createAccount(request))
  const navigation = page.getByRole('navigation', { name: '应用导航' })

  for (const route of ['/home', '/search']) {
    await page.goto(route)
    for (const name of ['工作台', '我的文档', '搜索']) {
      await expect(navigation.getByRole('link', { name, exact: true })).toBeInViewport({ ratio: 1 })
    }
  }

  const more = navigation.getByRole('button', { name: '更多页面' })
  await more.press('Enter')
  await page.keyboard.press('Tab')
  await expect(navigation.getByRole('link', { name: '我的小组' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(more).toBeFocused()
  await expect(more).toHaveAttribute('aria-expanded', 'false')

  await more.press('Enter')
  await navigation.getByRole('link', { name: '回收站' }).press('Enter')
  await expect(page).toHaveURL(/\/trash$/)
  await expect(navigation.getByRole('button', { name: '更多页面，当前是回收站' })).toHaveAttribute('aria-expanded', 'false')

  await page.emulateMedia({ reducedMotion: 'reduce' })
  const searchChunk = url => /\/Search-[^/]+\.js$/.test(url.pathname)
  const failure = page.getByRole('heading', { name: '页面暂时无法打开' })
  const reload = page.getByRole('button', { name: '重新加载页面' })
  const goBack = page.getByRole('button', { name: '返回上一页' })
  const search = navigation.getByRole('link', { name: '搜索', exact: true })
  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    const original = `/home?from=resource-${width}#workbench`
    await page.goto(original)
    const timeOrigin = await page.evaluate(() => performance.timeOrigin)
    await page.route(searchChunk, route => route.fulfill({ status: 503, body: '' }))
    try {
      const asset = page.waitForResponse(response => searchChunk(new URL(response.url())))
      await search.press('Enter')
      expect((await asset).status()).toBe(503)
      await expect(page).toHaveURL(/\/search$/)
      await expect(failure).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(reload).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(goBack).toBeFocused()
      await expect(goBack).toBeInViewport({ ratio: 1 })
      await page.screenshot({ path: testInfo.outputPath(`route-return-after-${width}.png`) })
      await page.keyboard.press('Enter')
      await expect(page).toHaveURL(original)
      await expect(page.getByRole('heading', { name: '工作台' })).toBeFocused()
      expect(await page.evaluate(() => performance.timeOrigin)).toBe(timeOrigin)
    } finally {
      await page.unroute(searchChunk)
    }

    let releaseAsset
    const loadingAsset = new Promise(resolve => { releaseAsset = resolve })
    await page.route(searchChunk, async route => {
      await loadingAsset
      await route.fulfill({ status: 503, body: '' })
    })
    try {
      await page.goto('/search?q=synthetic-resource-retry', { waitUntil: 'domcontentloaded' })
      await expect(page.getByRole('status').filter({ hasText: '正在加载页面，请稍候…' })).toBeVisible()
      releaseAsset()
      await expect(failure).toBeFocused()
      await expect(goBack).toHaveCount(0)
    } finally {
      releaseAsset()
      await page.unroute(searchChunk)
    }
    const reloaded = page.waitForEvent('domcontentloaded')
    await page.keyboard.press('Tab')
    await expect(reload).toBeFocused()
    await page.keyboard.press('Enter')
    await reloaded
    await expect(page.getByRole('heading', { name: '搜索文档' })).toBeVisible()
    await expect(page.getByRole('textbox', { name: '搜索标题和正文' })).toHaveValue('synthetic-resource-retry')
    await expect(page.getByText('没有找到相关文档')).toBeVisible()
  }
})

test('forced colors keep the current workspace page visible in navigation', async ({ page, request }, testInfo) => {
  await login(page, await createAccount(request))
  async function checkCurrent(link, name, width) {
    await expect(link).toBeInViewport({ ratio: 1 })
    const marker = await link.evaluate(control => {
      const style = getComputedStyle(control, '::after')
      return { content: style.content, width: style.borderBottomWidth, line: style.borderBottomStyle }
    })
    expect(marker).toEqual({ content: '""', width: '2px', line: 'solid' })
    await page.screenshot({ path: testInfo.outputPath(`${name}-${width}.png`), animations: 'disabled' })
  }

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ forcedColors: 'active', reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    await page.goto('/home')
    const navigation = page.getByRole('navigation', { name: '应用导航' })
    const library = navigation.getByRole('link', { name: '我的文档', exact: true })
    const template = navigation.getByRole('link', { name: '模板中心', exact: true })
    await library.press('Enter')
    await expect(page).toHaveURL(/\/docs$/)
    await expect(library).toHaveAttribute('aria-current', 'page')
    await page.locator('#workspace-main').focus()
    await expect(library).not.toBeFocused()
    await checkCurrent(library, 'library', width)

    if (width === 320) await navigation.getByRole('button', { name: '更多页面', exact: true }).press('Enter')
    await template.press('Enter')
    await expect(page).toHaveURL(/\/templates$/)
    await page.locator('#workspace-main').focus()
    if (width === 320) {
      const more = navigation.getByRole('button', { name: '更多页面，当前是模板中心' })
      await expect(more).toHaveAttribute('aria-expanded', 'false')
      await checkCurrent(more, 'more', width)
      await more.press('Enter')
      await expect(template).toHaveAttribute('aria-current', 'page')
      await checkCurrent(template, 'menu', width)
      await template.press('Escape')
      await expect(template).toBeHidden()
      await expect(more).toBeFocused()
    } else {
      await expect(template).toHaveAttribute('aria-current', 'page')
      await checkCurrent(template, 'templates', width)
    }
    await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
    const searchLink = navigation.getByRole('link', { name: '搜索', exact: true })
    await expect.poll(() => searchLink.evaluate(link => getComputedStyle(link, '::after').content)).toBe('none')
    await page.emulateMedia({ forcedColors: 'none' })
    const current = width === 320 ? navigation.getByRole('button', { name: '更多页面，当前是模板中心' }) : template
    await expect.poll(() => current.evaluate(link => getComputedStyle(link, '::after').content)).toBe('none')
  }
})

test('the workbench puts recent documents first even when ancillary reads fail', async ({ page, request }, testInfo) => {
  const nickname = '林舟'
  const account = await createAccount(request, nickname)
  await page.setViewportSize({ width: 320, height: 640 })
  await login(page, account)
  await expect(page.getByText('新建一篇文档，或请同伴与你共享文档。')).toBeInViewport({ ratio: 1 })
  await expect(page.getByRole('button', { name: '新建文档', exact: true })).toBeInViewport({ ratio: 1 })
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const [documentName] = workbenchSampleTitles
  const created = await request.post(`${backend}/api/doc`, {
    headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() },
    data: { title: documentName },
  })
  expect(created.ok()).toBe(true)
  expect((await created.json()).code).toBe(0)

  const recent = page.getByRole('region', { name: '最近文档' })
  const doc = recent.getByRole('link', { name: new RegExp(documentName) })
  const documentTitle = doc.getByText(documentName, { exact: true })
  const greeting = page.getByText(`你好，${nickname}`, { exact: true })
  const retry = page.getByRole('button', { name: '重试账号资料' })
  const profilePath = '**/api/account/me'
  for (const [width, height] of [[1280, 850], [320, 480]]) {
    await page.setViewportSize({ width, height })
    let failFirst
    const first = new Promise(resolve => { failFirst = resolve })
    await page.route(profilePath, async route => {
      await first
      await route.fulfill({ status: 503, json: { code: 503, message: '账号资料暂时无法加载' } })
    }, { times: 1 })
    await page.goto('/home')
    let top
    try {
      await expect(page.getByText(`你好，${account.username}`, { exact: true })).toBeVisible()
      await expect(documentTitle).toBeInViewport({ ratio: 1 })
      top = await documentTitle.evaluate(element => element.getBoundingClientRect().top)
    } finally {
      failFirst()
    }
    await expect(retry).toBeVisible()
    await expect(documentTitle).toBeInViewport({ ratio: 1 })
    expect(await documentTitle.evaluate(element => element.getBoundingClientRect().top)).toBe(top)

    let releaseRetry
    const second = new Promise(resolve => { releaseRetry = resolve })
    await page.route(profilePath, async route => {
      await second
      await route.continue()
    }, { times: 1 })
    const directory = recent.getByRole('link', { name: '全部文档' })
    try {
      await retry.press('Enter')
      await expect(retry).toBeFocused()
      await expect(retry).toHaveAttribute('aria-busy', 'true')
      if (width === 320) await directory.focus()
    } finally {
      releaseRetry()
    }
    await expect(retry).toHaveCount(0)
    await expect(width === 320 ? directory : greeting).toBeFocused()
    await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)

    await doc.press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')
    await page.getByRole('button', { name: '返回工作台' }).press('Enter')
    await expect(doc).toBeFocused()
    await expect(documentTitle).toBeInViewport({ ratio: 1 })
  }
  await test.step('verify the editorial layout and related actions at both widths', async () => {
    await verifyWorkbenchLayout({ page, request, token, testInfo })
  })
})

test('workbench recent document retries keep keyboard focus and announce the outcome', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const id = await createDocument(page)
  const path = '**/api/doc/workbench'
  const unavailable = { status: 503, json: { code: 503, message: '最近文档暂时无法加载' } }
  const recent = page.getByRole('region', { name: '最近文档', exact: true })
  const results = recent.getByRole('group', { name: '最近文档结果' })
  const status = recent.getByRole('status')
  const retry = recent.getByRole('button', { name: '重试文档概览' })
  const doc = results.locator(`[data-document-id="${id}"]`)
  const directory = recent.getByRole('link', { name: '全部文档' })
  const returnChecks = []
  page.on('request', req => {
    if (new URL(page.url()).pathname === '/home' && new URL(req.url()).pathname === `/api/doc/${id}/metadata`) {
      returnChecks.push(req.url())
    }
  })

  for (const [width, height] of [[1280, 850], [320, 480]]) {
    await page.setViewportSize({ width, height })
    await page.route(path, route => route.fulfill(unavailable), { times: 1 })
    await page.goto('/home')
    await expect(retry).toBeVisible()
    let failRetry
    const retryResponse = new Promise(resolve => { failRetry = resolve })
    await page.route(path, async route => {
      await retryResponse
      await route.fulfill(unavailable)
    }, { times: 1 })
    try {
      await retry.press('Enter')
      await expect(results).toBeFocused()
      await expect(results).toHaveAttribute('aria-busy', 'true')
      await expect(status).toHaveText('正在加载最近文档')
      const heading = recent.getByRole('heading', { name: '最近文档' })
      await expect.poll(() => heading.evaluate(element =>
        element.getBoundingClientRect().top >= document.querySelector('.workspace-header').getBoundingClientRect().bottom)).toBe(true)
    } finally {
      failRetry()
    }
    await expect(recent.getByRole('alert')).toBeVisible()
    await expect(results).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(retry).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(status).toHaveText('最近文档已加载，显示 1 篇')
    await expect(results).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(doc).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')
    await page.getByRole('button', { name: '返回工作台' }).press('Enter')
    await expect(doc).toBeFocused()
    await doc.press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')
    await page.goBack()
    await expect(doc).toBeFocused()

    await doc.press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')
    await page.route(path, route => route.fulfill(unavailable), { times: 1 })
    await page.goBack()
    await expect(retry).toBeVisible()
    await expect(page.getByRole('heading', { name: '工作台', exact: true })).toBeFocused()
    let showEmpty
    const emptyResponse = new Promise(resolve => { showEmpty = resolve })
    await page.route(path, async route => {
      await emptyResponse
      await route.fulfill({ json: { code: 0, data: { recent: [], ownedCount: 0, sharedCount: 0 } } })
    }, { times: 1 })
    try {
      await retry.press('Enter')
      await expect(status).toHaveText('正在加载最近文档')
      await page.keyboard.press('Shift+Tab')
      await expect(directory).toBeFocused()
    } finally {
      showEmpty()
    }
    await expect(status).toHaveText('没有最近文档')
    await expect(results.getByText('新建一篇文档，或请同伴与你共享文档。')).toBeVisible()
    await expect(doc).toHaveCount(0)
    expect(returnChecks).toHaveLength(0)
    await expect(directory).toBeFocused()
    await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
  }
})

test('workbench distinguishes same-title recent documents and returns to the chosen row', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const duplicateTitle = '校园阅读节｜现场协调与读者接待安排'
  const uniqueTitle = '校园阅读节｜志愿者联络表'
  const ids = []
  for (const title of [uniqueTitle, duplicateTitle, duplicateTitle]) {
    const response = await request.post(`${backend}/api/doc`, {
      headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() }, data: { title },
    })
    expect(response.status()).toBe(200)
    const result = await response.json()
    expect(result.code).toBe(0)
    ids.push(result.data.id)
  }
  const [unique, first, second] = ids
  const recent = page.getByRole('region', { name: '最近文档', exact: true })
  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.reload()
    const duplicates = recent.getByRole('link', { name: duplicateTitle, exact: true })
    await expect(duplicates).toHaveCount(2)
    for (const id of [first, second]) {
      const link = duplicates.and(recent.locator(`[data-document-id="${id}"]`))
      await expect(link).toHaveAccessibleDescription(new RegExp(`我创建的 文档 #${id} `))
      await expect(link.getByText(`文档 #${id}`, { exact: true })).toBeVisible()
    }
    const distinct = recent.getByRole('link', { name: uniqueTitle, exact: true })
    await expect(distinct).toHaveAttribute('data-document-id', String(unique))
    await expect(distinct.getByText(/^文档 #/)).toHaveCount(0)
    await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)

    await duplicates.first().scrollIntoViewIfNeeded()
    await duplicates.first().focus()
    await page.keyboard.press('Tab')
    const target = duplicates.last()
    await expect(target).toBeFocused()
    const targetId = await target.getAttribute('data-document-id')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp(`/docs/${targetId}\\?`))
    await expect(saved(page)).toHaveText('所有修改已保存')
    await page.goBack()
    await expect(recent.locator(`[data-document-id="${targetId}"]`)).toBeFocused()
  }
})

test('long document titles keep their version endings in both narrow lists', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const prefix = '校园阅读节｜图书馆与学生社团联合策划的春季校园阅读推广周活动执行方案及现场分工安排｜'
  const documents = new Map()
  for (const title of ['现场清单', prefix + '主持人版', prefix + '摄影组版']) {
    const response = await request.post(`${backend}/api/doc`, {
      headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() }, data: { title },
    })
    const result = await response.json()
    expect(result.code).toBe(0)
    documents.set(title, result.data.id)
  }
  for (const path of ['/home', '/docs']) {
    await page.goto(path)
    const target = page.getByRole('link', { name: prefix + '主持人版', exact: true })
    for (const width of [1280, 320, 1280, 320]) {
      await page.setViewportSize({ width, height: width === 320 ? 640 : 850 })
      for (const [title, id] of documents) {
        const link = page.getByRole('link', { name: title, exact: true })
        await expect(link).toHaveAttribute('data-document-id', String(id))
        const ending = link.locator('.cp-list-title-ending')
        if (width === 320 && title.startsWith(prefix)) {
          await expect(ending).toBeVisible()
          await expect(ending).toHaveAttribute('data-title', title)
          await expect(ending).toHaveCSS('direction', 'rtl')
          await expect(ending).toHaveCSS('text-overflow', 'ellipsis')
          const lines = await link.locator('.cp-list-title').evaluate(el =>
            el.getBoundingClientRect().height / parseFloat(getComputedStyle(el).lineHeight))
          expect(lines).toBeCloseTo(2, 1)
        } else {
          await expect(ending).toHaveCount(0)
        }
      }
      await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
    }
    await target.press('Enter')
    await expect(page).toHaveURL(url => url.pathname === '/docs/' + documents.get(prefix + '主持人版'))
    await expect(title(page)).toHaveText(prefix + '主持人版')
    await page.goBack()
    await expect(target).toBeFocused()
    await expect(target).toBeInViewport({ ratio: 1 })
  }
})

test('the first return from writing a new document remembers the saved passage', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const paragraphs = Array.from({ length: 48 }, (_, index) =>
    `第 ${index + 1} 段｜沿着河岸走进旧书店，整理读者们在书页间留下的故事。`)
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 850 })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    for (const origin of ['/home', '/docs', '/projects']) {
      const project = origin === '/projects'
      if (project) {
        const id = await createProject(page, request, '校刊编辑部')
        await page.goto('/projects?' + new URLSearchParams({ project: String(id), docKeyword: '夏季' }))
      } else await page.goto(origin)
      const create = page.getByRole('button', { name: '新建文档', exact: true })
      if (width === 320 && !project) await create.click()
      else await create.press('Enter')
      if (project) {
        const field = page.getByRole('textbox', { name: '新文档标题' })
        await field.fill('书店走访')
        await field.press('Enter')
      }
      await expect(saved(page)).toHaveText('所有修改已保存')
      if (width === 320 && !project) {
        await expect(editor(page)).not.toBeFocused()
        await editor(page).click()
      } else await expect(editor(page)).toBeFocused()
      const path = new URL(page.url()).pathname
      const id = path.split('/').at(-1)
      await page.keyboard.insertText(paragraphs.join('\n'))
      await expect(editor(page).locator('p')).toHaveCount(paragraphs.length)
      await expect(saved(page)).toHaveText('所有修改已保存')
      const passage = editor(page).getByText(paragraphs[26], { exact: true })
      await passage.evaluate(line => window.scrollBy({ top: line.getBoundingClientRect().top - 270, behavior: 'instant' }))
      await expect(passage).toBeInViewport({ ratio: 1 })
      const before = (await passage.boundingBox()).y
      const stateReads = []
      const trackState = request => { if (new URL(request.url()).pathname === '/api/doc/' + id + '/state') stateReads.push(id) }
      page.on('request', trackState)
      if (width === 320) await page.goBack()
      else await page.getByRole('button', { name: /^返回(工作台|文档列表|项目)$/ }).press('Enter')
      const link = project ? page.getByRole('link', { name: '打开刚建的文档 #' + id }) : page.locator(`a[data-document-id="${id}"]`)
      await expect(link).toBeFocused()
      page.off('request', trackState)
      expect(stateReads).toEqual([])
      await link.press('Enter')
      await expect(page).toHaveURL(url => url.pathname === path)
      await expect(saved(page)).toHaveText('所有修改已保存')
      await expect.poll(async () => Math.abs((await passage.boundingBox()).y - before)).toBeLessThan(8)
    }
  }
})

test('reopening recent work from the workbench respects the saved revision and active reading', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const id = await createDocument(page)
  const title = '校刊编务交接长稿'
  await rename(page, title)
  const paragraphs = Array.from({ length: 40 }, (_, index) =>
    `交接第 ${index + 1} 段。把现场记录补进校刊底稿，再把照片编号和作者姓名核对一遍。`)
  await editor(page).click()
  await page.keyboard.insertText(paragraphs.join('\n'))
  await expect(editor(page).locator('p')).toHaveCount(paragraphs.length)
  await expect(saved(page)).toHaveText('所有修改已保存')
  const recent = page.getByRole('region', { name: '最近文档', exact: true })
    .getByRole('link', { name: title, exact: true })
  const back = page.getByRole('button', { name: '返回工作台' })
  const middle = editor(page).getByText(paragraphs[23], { exact: true })
  const earlier = editor(page).getByText(paragraphs[10], { exact: true })
  let pendingSync
  await page.routeWebSocket('**/ws/collab', socket => {
    const server = socket.connectToServer()
    server.onMessage(async frame => {
      if (pendingSync && JSON.parse(frame).type === 'sync') {
        const hold = pendingSync
        hold.arrived.resolve()
        await hold.release.promise
      }
      socket.send(frame)
    })
  })
  async function whileSyncIsPending(read) {
    const hold = { arrived: Promise.withResolvers(), release: Promise.withResolvers() }
    pendingSync = hold
    try {
      await recent.press('Enter')
      await hold.arrived.promise
      return await read()
    } finally {
      pendingSync = null
      hold.release.resolve()
    }
  }
  await page.goto('/home')
  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await recent.press('Enter')
    await expect(page).toHaveURL(new RegExp(`/docs/${id}\\?`))
    await expect(saved(page)).toHaveText('所有修改已保存')
    const box = await middle.boundingBox()
    await page.mouse.move(width / 2, height / 2)
    await page.mouse.wheel(0, box.y - 265)
    await expect.poll(async () => (await middle.boundingBox()).y).toBeLessThan(270)
    await expect(middle).toBeInViewport({ ratio: 1 })
    if (width === 320) await page.goBack()
    else await back.press('Enter')
    await expect(recent).toBeFocused()
    await recent.press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')
    await expect(middle).toBeInViewport({ ratio: 1 })
    await back.press('Enter')
    await expect(recent).toBeFocused()

    const positionDuringSync = await whileSyncIsPending(async () => {
      await expect(earlier).toBeVisible()
      await page.mouse.move(width / 2, height / 2)
      await page.mouse.wheel(0, (await earlier.boundingBox()).y - 265)
      await expect.poll(async () => (await earlier.boundingBox()).y).toBeLessThan(273)
      await expect(earlier).toBeInViewport({ ratio: 1 })
      return (await earlier.boundingBox()).y
    })
    await expect(saved(page)).toHaveText('所有修改已保存')
    await expect(earlier).toBeInViewport({ ratio: 1 })
    await expect.poll(async () => Math.abs((await earlier.boundingBox()).y - positionDuringSync)).toBeLessThanOrEqual(16)
    await back.press('Enter')
    await expect(recent).toBeFocused()
    await recent.press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')
    await expect(earlier).toBeInViewport({ ratio: 1 })
    await back.press('Enter')
    await expect(recent).toBeFocused()
  }

  const last = editor(page).getByText(paragraphs.at(-1), { exact: true })
  await whileSyncIsPending(async () => {
    await expect(last).toBeVisible()
    await page.keyboard.press('Control+End')
    await expect(last).toBeInViewport({ ratio: 1 })
  })
  await expect(saved(page)).toHaveText('所有修改已保存')
  await expect(last).toBeInViewport({ ratio: 1 })
  await back.press('Enter')
  await expect(recent).toBeFocused()

  const peer = await page.context().newPage()
  try {
    await peer.goto(`/docs/${id}`)
    await expect(saved(peer)).toHaveText('所有修改已保存')
    await editor(peer).locator('p').first().click()
    await peer.keyboard.press('Control+Home')
    await peer.keyboard.insertText('协作者补写的卷首语。\n')
    await expect(editor(peer).locator('p').first()).toHaveText('协作者补写的卷首语。')
    await expect(saved(peer)).toHaveText('所有修改已保存')
  } finally {
    await peer.close()
  }
  await recent.press('Enter')
  await expect(saved(page)).toHaveText('所有修改已保存')
  await expect(editor(page).getByText('协作者补写的卷首语。', { exact: true })).toBeInViewport({ ratio: 1 })
  await expect(middle).not.toBeInViewport()
})

async function createReadingFixture(page, request, newerDocuments = 0) {
  await login(page, await createAccount(request))
  const id = await createDocument(page)
  const name = '河岸书店走访'
  await rename(page, name)
  const lines = Array.from({ length: 48 }, (_, i) => '走访第 ' + (i + 1) + ' 段。编辑部沿着河岸，寻找街角还亮着灯的独立书店。')
  await editor(page).click()
  await page.keyboard.insertText(lines.join('\n'))
  await expect(editor(page).locator('p')).toHaveCount(lines.length)
  await expect(saved(page)).toHaveText('所有修改已保存')
  const project = await createProject(page, request, '校刊编务')
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const headers = { Authorization: 'Bearer ' + token }
  async function includeDocument(docId) {
    const response = await request.post(backend + '/api/projects/' + project + '/documents', { headers, data: { docId } })
    expect((await response.json()).code).toBe(0)
  }
  await includeDocument(id)
  for (let i = 0; i < newerDocuments; i++) {
    const response = await request.post(backend + '/api/doc', {
      headers: { ...headers, 'Idempotency-Key': randomUUID() }, data: { title: '书店采访记录 ' + i },
    })
    await includeDocument((await response.json()).data.id)
  }
  return { project, lines, row: page.getByRole('link', { name, exact: true }) }
}

test('opening a document at its start never inherits the scroll offset of a long list', async ({ page, request }) => {
  const { project, lines, row } = await createReadingFixture(page, request, 10)
  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    for (const library of [true, false]) {
      const source = library ? '/docs?' + new URLSearchParams({ keyword: '书店' })
        : '/projects?' + new URLSearchParams({ project, docKeyword: '书店' })
      await page.goto(source)
      await expect(row).toBeVisible()
      const back = page.getByRole('button', { name: library ? '返回文档列表' : '返回项目', exact: true })
      await row.scrollIntoViewIfNeeded()
      await row.press('Enter')
      await expect(saved(page)).toHaveText('所有修改已保存')
      const opening = editor(page).getByText(lines[0], { exact: true })
      await expect(opening).toBeInViewport({ ratio: 1 })
      if (width === 320) await page.goBack()
      else await back.press('Enter')
      await expect(row).toBeFocused()
      await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
      await row.press('Enter')
      await expect(saved(page)).toHaveText('所有修改已保存')
      await expect(opening).toBeInViewport({ ratio: 1 })
      expect(await page.evaluate(() => window.scrollY)).toBe(0)
    }
  }
})

test('the library and project lists resume the same saved passage without changing filters', async ({ page, request }) => {
  const { project, lines, row } = await createReadingFixture(page, request)
  const passage = editor(page).getByText(lines[26], { exact: true })
  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    for (const library of [true, false]) {
      const source = library ? '/docs?' + new URLSearchParams({ keyword: '书店' })
        : '/projects?' + new URLSearchParams({ project, docKeyword: '书店' })
      await page.goto(source)
      const filter = page.getByRole('textbox', { name: library ? '按文档标题筛选' : '筛选项目内文档' })
      await expect(row).toBeVisible()
      if (library) await filter.fill('下次选题')
      await row.press('Enter')
      await expect(saved(page)).toHaveText('所有修改已保存')
      await page.mouse.move(width / 2, height / 2)
      await page.mouse.wheel(0, (await passage.boundingBox()).y - 260)
      await expect.poll(async () => (await passage.boundingBox()).y).toBeLessThan(270)
      const back = page.getByRole('button', { name: library ? '返回文档列表' : '返回项目', exact: true })
      if (width === 320) await page.goBack()
      else await back.press('Enter')
      await expect(row).toBeFocused()
      await expect(filter).toHaveValue(library ? '下次选题' : '书店')
      await row.press('Enter')
      await expect(saved(page)).toHaveText('所有修改已保存')
      await expect(passage).toBeInViewport({ ratio: 1 })
      await back.press('Enter')
      await expect(row).toBeFocused()
      await page.getByRole('link', { name: '工作台', exact: true }).press('Enter')
      await row.press('Enter')
      await expect(saved(page)).toHaveText('所有修改已保存')
      await expect(passage).toBeInViewport({ ratio: 1 })
      await page.reload()
      await expect(saved(page)).toHaveText('所有修改已保存')
      await expect(passage).not.toBeInViewport()
    }
  }
})

test('share and collaborator dialogs keep keyboard focus at desktop and narrow widths', async ({ page, request }) => {
  await login(page, await createAccount(request))
  await createDocument(page)

  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 850 })
    const shareButton = page.getByRole('button', { name: '分享链接' })
    await shareButton.press('Enter')
    const share = page.getByRole('dialog', { name: '分享文档链接' })
    await share.getByRole('button', { name: '设置协作者权限' }).press('Enter')
    const collaborators = page.getByRole('dialog', { name: /^协作者管理/ })
    await expect(collaborators.getByText('尚未添加协作者')).toBeVisible()
    await collaborators.getByRole('button', { name: '返回分享' }).press('Enter')
    await expect(share).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(share).toBeHidden()
    await expect(shareButton).toBeFocused()

    await shareButton.press('Enter')
    const copy = share.getByRole('button', { name: '复制链接' })
    await expect(copy).toBeFocused()
    await copy.evaluate(button => button.blur())
    await expect(page.locator('body')).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(share).toBeHidden()
    await expect(shareButton).toBeFocused()
  }
})

test('retrying a collaborator list keeps keyboard navigation at the list', async ({ page, request }) => {
  const owner = await createAccount(request)
  const member = await createAccount(request)
  await login(page, owner)
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const created = await request.post(`${backend}/api/doc`, {
    headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() }, data: { title: '周五活动协作清单' },
  })
  const result = await created.json()
  expect(result.code).toBe(0)
  const id = result.data.id
  const endpoint = url => url.pathname === `/api/doc/${id}/collaborators`
  const failRead = route => route.fulfill({ status: 503, json: { code: 503, message: '协作者名单暂时无法加载' } })
  const shareButton = page.getByRole('button', { name: '分享链接', exact: true })
  const share = page.getByRole('dialog', { name: '分享文档链接' })
  const manage = share.getByRole('button', { name: '设置协作者权限' })
  const modal = page.getByRole('dialog', { name: /^协作者管理/ })
  const results = modal.getByRole('region', { name: '协作者名单' })
  const retry = results.getByRole('button', { name: '刷新列表' })
  const back = modal.getByRole('button', { name: '返回分享' })
  const error = results.getByRole('alert')
  const empty = results.getByText('尚未添加协作者')

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.goto('/docs/' + id)
    await expect(saved(page)).toHaveText('所有修改已保存')
    await page.route(endpoint, failRead, { times: 1 })
    await shareButton.press('Enter')
    await manage.press('Enter')
    await expect(error).toContainText('协作者名单暂时无法加载')

    for (const failed of [true, false]) {
      const hold = Promise.withResolvers()
      await page.route(endpoint, async route => {
        await hold.promise
        if (failed) await failRead(route)
        else await route.continue()
      }, { times: 1 })
      try {
        await retry.press('Enter')
        await expect(results).toBeFocused()
        await expect(results.getByRole('status')).toHaveText('正在读取协作者名单…')
        await expect(results.getByRole('status')).toBeInViewport({ ratio: 1 })
      } finally {
        hold.resolve()
      }
      await expect(failed ? error : empty).toBeVisible()
      await expect(results).toBeFocused()
      await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
      await page.keyboard.press('Tab')
      await expect(failed ? retry : back).toBeFocused()
    }
    await page.keyboard.press('Enter')
    await expect(share.getByRole('button', { name: '复制链接' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(shareButton).toBeFocused()
  }

  await grantEditor(page, request, id, member.username)
  await page.route(endpoint, failRead, { times: 1 })
  await shareButton.press('Enter')
  await manage.press('Enter')
  await expect(error).toBeVisible()
  const hold = Promise.withResolvers()
  await page.route(endpoint, async route => { await hold.promise; await route.continue() }, { times: 1 })
  const username = modal.getByRole('textbox', { name: '已注册用户名' })
  try {
    await retry.press('Enter')
    await expect(results).toBeFocused()
    await expect(results.getByRole('status')).toHaveText('正在读取协作者名单…')
    await username.fill('下一位协作者')
  } finally {
    hold.resolve()
  }
  const permission = results.getByRole('combobox', { name: `${member.username} 的权限` })
  await expect(permission).toBeEnabled()
  await expect(username).toBeFocused()
  await expect(username).toHaveValue('下一位协作者')
  await page.keyboard.press('Tab')
  await expect(modal.getByRole('combobox', { name: '访问权限', exact: true })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(modal.getByRole('button', { name: '添加协作者' })).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(permission).toBeFocused()
})

test('a late clipboard failure keeps the current share action reachable by keyboard', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const response = await request.post(`${backend}/api/doc`, {
    headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() }, data: { title: '读书节协作清单' },
  })
  expect(response.ok()).toBe(true)
  const result = await response.json()
  expect(result.code).toBe(0)
  const id = result.data.id
  await page.addInitScript(() => {
    window.pendingClipboardRejections = []
    Object.defineProperty(navigator.clipboard, 'writeText', { configurable: true, value: () => new Promise((_, reject) => {
      window.pendingClipboardRejections.push(() => reject(new DOMException('Clipboard denied', 'NotAllowedError')))
    }) })
  })
  const start = page.getByRole('button', { name: '分享链接', exact: true })
  const share = page.getByRole('dialog', { name: '分享文档链接' })
  const copy = share.getByRole('button', { name: '复制链接' })
  const manage = share.getByRole('button', { name: '设置协作者权限' })
  const link = share.getByRole('textbox', { name: '文档分享链接' })
  const status = share.getByRole('status')

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.goto('/docs/' + id)
    await expect(saved(page)).toHaveText('所有修改已保存')
    await start.press('Enter')
    await expect(copy).toBeFocused()
    await page.keyboard.press('Enter')
    await page.waitForFunction(() => window.pendingClipboardRejections.length === 1)
    await expect(copy).toHaveClass(/ant-btn-loading/)
    await page.keyboard.press('Tab')
    await expect(manage).toBeFocused()
    await page.evaluate(() => window.pendingClipboardRejections.shift()())
    await expect(status).toHaveText('无法自动复制。可从上方链接框手动复制。')
    await expect(manage).toBeFocused()
    await expect(status).toBeInViewport({ ratio: 1 })
    await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)

    await page.keyboard.press('Enter')
    const collaborators = page.getByRole('dialog', { name: /^协作者管理/ })
    await expect(collaborators.getByText('尚未添加协作者')).toBeVisible()
    await expect(share).toBeHidden()
    await collaborators.getByRole('button', { name: '返回分享' }).press('Enter')
    await expect(copy).toBeFocused()

    await page.keyboard.press('Enter')
    await page.waitForFunction(() => window.pendingClipboardRejections.length === 1)
    await expect(status).toBeEmpty()
    await page.evaluate(() => window.pendingClipboardRejections.shift()())
    await expect(link).toBeFocused()
    await expect(status).toHaveText('无法自动复制。可从上方链接框手动复制。')
    const address = new URL('/docs/' + id, page.url()).href
    expect(await link.evaluate(input => input.value.slice(input.selectionStart, input.selectionEnd))).toBe(address)
    await page.keyboard.press('Escape')
    await expect(share).toBeHidden()
    await expect(start).toBeFocused()
  }
})

test('adding and changing a collaborator confirms the grant in place and keeps sharing reachable', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const colleague = await createAccount(request)

  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 850 })
    await page.goto('/home')
    const docId = await createDocument(page)
    await page.getByRole('button', { name: '分享链接', exact: true }).press('Enter')
    await page.getByRole('button', { name: '设置协作者权限', exact: true }).press('Enter')
    const dialog = page.getByRole('dialog', { name: /^协作者管理/ })
    await dialog.getByRole('textbox', { name: '已注册用户名' }).fill(colleague.username)
    const submit = dialog.getByRole('button', { name: '添加协作者' })
    await expect(submit).toBeEnabled()
    await submit.press('Enter')
    const confirmation = dialog.getByRole('status').filter({ hasText: '已添加协作者' })
    await expect(confirmation).toContainText(colleague.username)
    await expect(confirmation).toContainText('本次授予只读')
    await expect(confirmation).toBeFocused()
    await expect(confirmation).toBeInViewport({ ratio: 1 })
    const row = dialog.getByRole('listitem').filter({ hasText: colleague.username })
    const permission = row.getByRole('combobox', { name: `${colleague.username} 的权限`, exact: true })
    await expect(permission).toBeEnabled()
    const endpoint = url => url.pathname.startsWith(`/api/doc/${docId}/collaborators/`)
    const held = Promise.withResolvers()
    await page.route(endpoint, async route => { await held.promise; await route.continue() }, { times: 1 })
    try {
      await permission.press('Enter')
      await expect(permission).toHaveAttribute('aria-expanded', 'true')
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('Enter')
      await expect(row.getByRole('status')).toHaveText('正在将权限改为可编辑…')
      await expect(permission).toBeDisabled()
      await expect(permission).toBeFocused()
    } finally { held.resolve() }
    await expect(row.getByRole('status')).toHaveText('权限已更新为可编辑')
    await expect(permission).toBeEnabled()
    await expect(permission).toBeFocused()
    await dialog.getByRole('button', { name: '返回分享' }).press('Enter')
    await expect(page.getByRole('dialog', { name: '分享文档链接' }).getByRole('button', { name: '复制链接' })).toBeFocused()
  }
})

test('collaborator removal can be cancelled and returns focus to the same account', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const docId = await createDocument(page)
  const first = await createAccount(request)
  const second = await createAccount(request)
  await grantEditor(page, request, docId, first.username)
  await grantEditor(page, request, docId, second.username)

  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 850 })
    await page.getByRole('button', { name: '分享链接', exact: true }).press('Enter')
    await page.getByRole('button', { name: '设置协作者权限', exact: true }).press('Enter')
    const management = page.getByRole('dialog', { name: /^协作者管理/ })
    await expect(management.getByRole('button', { name: `移除「${second.username}」的访问权限` })).toBeVisible()
    const trigger = management.getByRole('button', { name: `移除「${first.username}」的访问权限` })
    await trigger.press('Enter')
    const confirmation = page.getByRole('dialog', { name: '移除文档访问权限？' })
    await expect(confirmation.getByRole('strong')).toHaveText(first.username)
    const cancel = confirmation.getByRole('button', { name: /^取\s*消$/ })
    await expect(cancel).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(confirmation.getByRole('button', { name: '移除权限', exact: true })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(confirmation).toBeHidden()
    await expect(trigger).toBeFocused()

    await management.getByRole('button', { name: '返回分享' }).press('Enter')
    await page.getByRole('dialog', { name: '分享文档链接' }).getByRole('button', { name: /^关\s*闭$/ }).press('Enter')
  }
})

test('login surfaces Chinese messages for bad credentials, offline, timeout, and HTTP errors', async ({ page, context, request }) => {
  const account = await createAccount(request)
  const endpoint = `${backend}/api/auth/login`
  const loginButton = page.getByRole('button', { name: /^登\s*录$/ })
  await page.goto('/login')
  await page.getByLabel('用户名').fill(account.username)
  await page.getByLabel('密码', { exact: true }).fill('Incorrect fixture password')
  await loginButton.click()
  await expect(page.getByText('用户名或密码错误', { exact: true })).toBeVisible()

  await context.setOffline(true)
  try {
    await loginButton.click()
    await expect(page.getByText('无法连接服务，请检查网络后重试。', { exact: true })).toBeVisible()
  } finally {
    await context.setOffline(false)
  }

  await page.route(endpoint, () => { /* Keep the browser request open until Axios times out. */ })
  await loginButton.click()
  await expect(page.getByText('请求超时，请稍后重试。', { exact: true })).toBeVisible({ timeout: 17_000 })
  await page.unroute(endpoint)

  const failures = [
    [403, '当前账号没有权限执行此操作。'], [404, '资源不存在或已被删除。'],
    [409, '数据已发生变化或正在处理，请刷新后重试。'], [429, '操作过于频繁，请稍后重试。'],
    [500, '服务器处理失败，请稍后重试。'], [503, '服务暂不可用，请稍后重试。'],
  ]
  for (const [status, expected] of failures) {
    await page.route(endpoint, route => route.fulfill({ status, contentType: 'text/html',
      headers: { 'access-control-allow-origin': new URL(page.url()).origin }, body: 'gateway error' }), { times: 1 })
    await loginButton.click()
    await expect(page.getByText(expected, { exact: true })).toBeVisible()
  }
  await login(page, account)
})

test('document creation replaces its failure toast and dismisses it on success', async ({ page, request }) => {
  const contextWarnings = []
  page.on('console', message => {
    if (/static function.*context/i.test(message.text())) contextWarnings.push(message.text())
  })
  await login(page, await createAccount(request))
  await page.getByRole('link', { name: '我的文档' }).click()
  let failures = 0
  await page.route(`${backend}/api/doc`, route => route.fulfill({
    status: 503,
    headers: { 'access-control-allow-origin': new URL(page.url()).origin },
    json: { code: 503, message: ++failures === 1 ? '服务暂不可用，请稍后重试。' : '服务仍在恢复，请稍后重试。' },
  }), { times: 2 })
  const create = page.getByRole('button', { name: /新建文档$/ })
  await create.click()
  const toast = page.locator('.ant-message-error')
  await expect(toast).toHaveCount(1)
  await expect(toast).toContainText('服务暂不可用，请稍后重试。 创建结果未确认。')
  await expect(toast.locator('.anticon')).toHaveCSS('color', 'rgb(180, 35, 24)')
  await expect(create).not.toHaveClass(/ant-btn-loading/)
  await create.press('Enter')
  await expect(toast).toContainText('服务仍在恢复，请稍后重试。 创建结果未确认。')
  await expect(toast).toHaveCount(1)
  await expect(create).not.toHaveClass(/ant-btn-loading/)
  expect(contextWarnings).toEqual([])
  await create.press('Enter')
  await expect(page).toHaveURL(/\/docs\/\d+(\?|$)/)
  await expect(toast).toBeHidden({ timeout: 700 })
  await expect(saved(page)).toHaveText('所有修改已保存')
})

test('the workbench keeps a way back to the sixth document when newer work displaces it', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  async function add(title) {
    const reply = await request.post(backend + '/api/doc', {
      headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() }, data: { title },
    })
    expect((await reply.json()).code).toBe(0)
  }
  for (let i = 0; i < 6; i++) await add('河岸走访 ' + i)
  const rows = page.locator('.cp-recent-link')
  const checks = []
  page.on('request', req => {
    if (new URL(page.url()).pathname === '/home' && req.url().endsWith('/metadata')) checks.push(req.url())
  })
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 850 })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    await page.goto('/home')
    await expect(rows).toHaveCount(6)
    const id = await rows.last().getAttribute('data-document-id')
    const title = await rows.last().locator('strong').innerText()
    const entry = page.locator('a[data-document-id="' + id + '"]')
    checks.length = 0
    await entry.press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')
    await page.goBack()
    await expect(entry).toBeFocused()
    expect(checks).toHaveLength(0)
    await entry.press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')
    await add('校刊进度 ' + width)
    if (width === 320) await page.goBack()
    else await page.getByRole('button', { name: '返回工作台' }).press('Enter')
    await expect(entry).toBeFocused()
    await expect(entry).toBeInViewport({ ratio: 1 })
    await expect(entry).toContainText(title)
    await expect(rows).toHaveCount(6)
    await expect(rows.first()).toContainText('校刊进度 ' + width)
    expect(checks).toEqual([backend + '/api/doc/' + id + '/metadata'])
    await entry.press('Enter')
    await expect(page).toHaveURL(url => url.pathname === '/docs/' + id)
    await expect(saved(page)).toHaveText('所有修改已保存')
  }
})

test('a newly written workbench document stays reachable after six newer arrivals', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const recent = page.locator('.cp-recent-link')
  const checks = []
  page.on('request', req => {
    if (new URL(page.url()).pathname === '/home' && /\/(state|metadata)$/.test(req.url())) checks.push(req.url())
  })
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 850 })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    await page.goto('/home')
    await page.getByRole('button', { name: '新建文档', exact: true }).press('Enter')
    await expect(editor(page)).toBeFocused()
    const path = new URL(page.url()).pathname
    const id = path.split('/').at(-1)
    const name = await title(page).innerText()
    const marker = '口述史整理，第一次采访。' + width
    await append(page, marker)
    for (let i = 0; i < 6; i++) {
      const reply = await request.post(backend + '/api/doc', {
        headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() },
        data: { title: i === 5 ? name : '采访计划 ' + i },
      })
      expect((await reply.json()).code).toBe(0)
    }
    checks.length = 0
    if (width === 320) await page.goBack()
    else await page.getByRole('button', { name: '返回工作台' }).press('Enter')
    const entry = page.getByRole('link', { name: '打开刚建的文档 #' + id })
    await expect(entry).toBeFocused()
    await expect(entry).toBeInViewport({ ratio: 1 })
    await expect(entry).toContainText(name)
    await expect(recent).toHaveCount(6)
    await expect(recent.first()).toContainText(name)
    expect(checks).toEqual([backend + '/api/doc/' + id + '/state'])
    await entry.press('Enter')
    await expect(page).toHaveURL(url => url.pathname === path)
    await expect(editor(page)).toHaveText(marker)

    const hold = Promise.withResolvers()
    await page.route('**/api/doc/' + id + '/state', async route => {
      await hold.promise
      await route.fulfill({ status: 503, json: { code: 503, message: '稍后重试' } })
    }, { times: 1 })
    const all = page.getByRole('link', { name: '全部文档', exact: true })
    try {
      await page.getByRole('button', { name: '返回工作台' }).press('Enter')
      await expect(page.getByText('正在核对刚建的文档…')).toBeInViewport({ ratio: 1 })
      await expect(entry).toHaveCount(0)
      await all.focus()
    } finally { hold.resolve() }
    const retry = page.getByRole('button', { name: '重试核对' })
    await expect(retry).toBeInViewport({ ratio: 1 })
    await expect(all).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(retry).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(entry).toBeFocused()
    await expect(entry).toBeInViewport({ ratio: 1 })
  }
})

test('a shared document renamed outside the active filter is checked again on return and after revocation', async ({ page, browser, request }) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const headers = { Authorization: 'Bearer ' + token }
  const account = await createAccount(request)
  const reader = await browser.newPage()
  try {
    await login(reader, account)
    const filter = reader.getByRole('textbox', { name: '按文档标题筛选' })
    for (const width of [1280, 320]) {
      const permission = width === 320 ? 1 : 2
      await reader.setViewportSize({ width, height: width === 320 ? 640 : 850 })
      await reader.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
      const id = await createDocument(page)
      const original = '河岸走访 ' + width
      await rename(page, original)
      const members = backend + '/api/doc/' + id + '/collaborators'
      const grant = await request.post(members, { headers, data: { username: account.username, permission } })
      expect((await grant.json()).code).toBe(0)
      const list = await request.get(members, { headers })
      const member = (await list.json()).data.find(item => item.username === account.username)
      const entry = reader.locator('a[data-document-id="' + id + '"]')
      await reader.goto('/docs?' + new URLSearchParams({ scope: 'shared', keyword: original }))
      await filter.fill('走访后记')
      await entry.press('Enter')
      const status = permission === 1 ? '只读 · 内容已同步' : '所有修改已保存'
      await expect(saved(reader)).toHaveText(status)
      await rename(page, '街角，灯火未熄')
      if (width === 320) await reader.goBack()
      else await reader.getByRole('button', { name: '返回文档列表' }).press('Enter')
      await expect(entry).toBeFocused()
      await expect(entry).toBeInViewport({ ratio: 1 })
      await expect(entry).toContainText('街角，灯火未熄')
      await expect(filter).toHaveValue('走访后记')
      await expect(reader.getByText('没有匹配的标题，试试其他关键词')).toBeVisible()
      await entry.press('Enter')
      await expect(saved(reader)).toHaveText(status)
      const revoke = await request.delete(members + '/' + member.userId, { headers })
      expect((await revoke.json()).code).toBe(0)
      await reader.goBack()
      await expect(reader.getByText('刚查看的文档已移入回收站或无法访问。')).toBeVisible()
      await expect(entry).toHaveCount(0)
      await expect(reader.locator('main')).not.toContainText('街角，灯火未熄')
      await page.goto('/home')
    }
  } finally { await reader.close() }
})

test('creating from filtered documents preserves the draft and checks the new document before reopening', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const filter = page.getByRole('textbox', { name: '按文档标题筛选' })
  const back = page.getByRole('button', { name: '返回文档列表' })
  for (const width of [1280, 320]) {
    const draft = width === 320 ? '' : '采访'
    const scope = width === 320 ? 'shared' : 'owned'
    await page.setViewportSize({ width, height: width === 320 ? 640 : 850 })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    await page.goto('/docs?' + new URLSearchParams({ keyword: '走访', scope }))
    await filter.fill(draft)
    await page.getByRole('button', { name: '新建文档', exact: true }).press('Enter')
    await expect(editor(page)).toBeFocused()
    const path = new URL(page.url()).pathname
    const id = path.split('/').at(-1)
    const entry = page.getByRole('link', { name: '打开刚建的文档 #' + id })
    const statePath = '/api/doc/' + id + '/state'
    expect(decodeURIComponent(page.url())).not.toContain('采访')
    await rename(page, '旧书店定稿')
    if (width === 320) await page.goBack()
    else await back.press('Enter')
    await expect(entry).toBeFocused()
    await expect(entry).toBeInViewport({ ratio: 1 })
    await expect(entry).toContainText('旧书店定稿')
    await expect(filter).toHaveValue(draft)
    await expect(page).toHaveURL(url => url.searchParams.get('keyword') === '走访' && url.searchParams.get('scope') === scope)
    await entry.press('Enter')
    await expect(page).toHaveURL(url => url.pathname === path)
    await expect(saved(page)).toHaveText('所有修改已保存')
    const hold = Promise.withResolvers()
    await page.route(url => url.pathname === statePath, async route => {
      await hold.promise
      await route.fulfill({ status: 503, json: { code: 503, message: '暂时不可用' } })
    }, { times: 1 })
    try {
      await back.press('Enter')
      await expect(page.getByText('正在核对刚建的文档…')).toBeVisible()
      await expect(entry).toHaveCount(0)
      await filter.fill('继续查找')
    } finally { hold.resolve() }
    const retry = page.getByRole('button', { name: '重试核对', exact: true })
    await expect(retry).toBeVisible()
    await expect(filter).toBeFocused()
    await retry.press('Enter')
    await expect(entry).toBeFocused()
    await expect(filter).toHaveValue('继续查找')
    await entry.press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')
    const removed = await request.delete(backend + '/api/doc/' + id, { headers: { Authorization: 'Bearer ' + token } })
    expect((await removed.json()).code).toBe(0)
    await page.goBack()
    await expect(page.getByText('刚建的文档已移入回收站或无法访问。')).toBeVisible()
    await expect(entry).toHaveCount(0)
    await expect(page.locator('main')).not.toContainText('旧书店定稿')
  }
})

test('a confirmed copy returns to the exact library filter with its own link and draft', async ({ page, browser, request }) => {
  await login(page, await createAccount(request))
  const id = await createDocument(page)
  const original = '春天的旧书店'
  await rename(page, original)
  const account = await createAccount(request)
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const grant = await request.post(backend + '/api/doc/' + id + '/collaborators', {
    headers: { Authorization: 'Bearer ' + token }, data: { username: account.username, permission: 1 },
  })
  expect((await grant.json()).code).toBe(0)
  const reader = await browser.newPage()
  try {
    await login(reader, account)
    const field = reader.getByRole('textbox', { name: '按文档标题筛选' })
    const draft = '给小店的信'
    const checks = []
    reader.on('request', req => {
      if (req.url().endsWith('/state')) checks.push(req.url())
    })
    for (const [width, mode] of [[1280, 'editor'], [320, 'editor'], [1280, 'list'], [320, 'pending']]) {
      const matches = mode === 'list'
      const name = matches ? '书店访谈提纲' : '周末访谈提纲'
      await reader.setViewportSize({ width, height: width === 320 ? 640 : 850 })
      await reader.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
      await reader.goto('/docs?' + new URLSearchParams({ scope: matches ? 'all' : 'shared', keyword: '书店' }))
      const from = reader.url()
      await field.fill(draft)
      if (mode === 'editor') {
        await reader.getByRole('link', { name: original, exact: true }).press('Enter')
        await expect(saved(reader)).toHaveText('只读 · 内容已同步')
        await reader.getByRole('button', { name: '更多文档操作' }).press('Enter')
      } else {
        await reader.getByRole('button', { name: '更多操作：' + original }).press('Enter')
      }
      await reader.getByRole('menuitem', { name: '创建副本' }).press('Enter')
      const dialog = reader.getByRole('dialog', { name: '创建独立副本' })
      await dialog.getByRole('textbox', { name: '副本文档标题' }).fill(name)
      let acceptedId
      if (mode === 'pending') {
        await reader.route('**/api/doc/' + id + '/copy', async route => {
          const result = await route.fetch()
          const reply = await result.json()
          expect(reply.code).toBe(0)
          acceptedId = reply.data.id
          await route.abort('failed')
        }, { times: 1 })
      }
      await dialog.getByRole('button', { name: '创建副本' }).press('Enter')
      if (mode === 'pending') {
        await expect(dialog.getByRole('alert')).toContainText('副本创建结果未确认')
        await dialog.getByRole('button', { name: '稍后确认' }).press('Enter')
        await expect(dialog).toBeHidden()
        await reader.reload()
        await field.fill(draft)
        await reader.getByRole('region', { name: '待确认的副本' }).getByRole('button', { name: '确认原副本' }).press('Enter')
      }
      await expect(title(reader)).toHaveText(name)
      await expect(saved(reader)).toHaveText('所有修改已保存')
      const path = new URL(reader.url()).pathname
      expect(path).not.toBe('/docs/' + id)
      const copyId = path.split('/').at(-1)
      if (mode === 'pending') expect(Number(copyId)).toBe(acceptedId)
      expect(decodeURIComponent(reader.url())).not.toContain(draft)
      checks.length = 0
      if (matches) await reader.goBack()
      else await reader.getByRole('button', { name: '返回文档列表' }).press('Enter')
      await expect(reader).toHaveURL(from)
      const entry = reader.locator('a[data-document-id="' + copyId + '"]')
      await expect(entry).toBeFocused()
      await expect(entry).toBeInViewport({ ratio: 1 })
      await expect(entry).toContainText(name)
      await expect(field).toHaveValue(draft)
      expect(checks).toEqual(matches ? [] : [backend + '/api/doc/' + copyId + '/state'])
      await entry.press('Enter')
      await expect(reader).toHaveURL(url => url.pathname === path)
      await expect(saved(reader)).toHaveText('所有修改已保存')
    }
  } finally { await reader.close() }
})

test('renaming a document from filtered results leaves a direct way to open the confirmed document', async ({ page, request }, testInfo) => {
  await login(page, await createAccount(request))
  const filter = page.getByRole('textbox', { name: '按文档标题筛选' })
  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.goto('/home')
    const id = await createDocument(page)
    const previousTitle = `校刊草稿 ${width}`
    const nextTitle = `正式交接稿 ${width}`
    await rename(page, previousTitle)
    await page.goto('/docs?scope=owned')
    await filter.fill(previousTitle)
    await filter.press('Enter')
    const list = page.getByRole('region', { name: '文档列表' })
    await expect(list.getByRole('link', { name: previousTitle, exact: true })).toBeVisible()
    const actions = list.getByRole('button', { name: `更多操作：${previousTitle}` })
    const editTitle = page.getByRole('menuitem', { name: '重命名', exact: true })
    await actions.press('Enter')
    await editTitle.press('Enter')
    const result = page.getByRole('region', { name: '重命名结果' })
    const open = result.getByRole('link', { name: '打开文档' })
    const dialog = page.getByRole('dialog', { name: '重命名文档' })
    const input = dialog.getByRole('textbox', { name: '文档标题' })
    await expect(input).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(actions).toBeFocused()
    await expect(result).toBeHidden()
    await actions.press('Enter')
    await editTitle.press('Enter')
    await input.fill(nextTitle)
    await input.press('Enter')
    await expect(dialog).toBeHidden()
    await expect(list.getByText('没有匹配的标题，试试其他关键词')).toBeVisible()
    await expect(filter).toHaveValue(previousTitle)
    await expect(result).toHaveText(new RegExp(`已重命名为 ${nextTitle}`))
    await expect(open).toBeFocused()
    await expect(open).toBeInViewport({ ratio: 1 })
    await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
    const token = await page.evaluate(() => localStorage.getItem('collab-token'))
    const savedTitle = await request.get(`${backend}/api/doc/${id}/metadata`, { headers: { Authorization: `Bearer ${token}` } })
    expect((await savedTitle.json()).data.title).toBe(nextTitle)
    await page.screenshot({ path: testInfo.outputPath(`rename-filtered-${width}.png`) })
    if (width === 320) {
      await page.route(url => url.pathname === '/api/doc/list' && url.searchParams.get('keyword') === previousTitle,
        route => route.fulfill({ status: 503, json: { code: 503, message: '文档列表暂时不可用' } }), { times: 1 })
      await page.getByRole('button', { name: '刷新文档列表' }).press('Enter')
      await expect(list.getByRole('button', { name: '重试文档列表' })).toBeVisible()
      await expect(result).toContainText(nextTitle)
    }
    await open.press('Enter')
    await expect(page).toHaveURL(new RegExp(`/docs/${id}\\?`))
    await expect(title(page)).toHaveText(nextTitle)
    await expect(saved(page)).toHaveText('所有修改已保存')
    await page.getByRole('button', { name: '返回文档列表' }).press('Enter')
    await expect(filter).toHaveValue(previousTitle)
  }
})

test('only unresolved document creations enter the recovery panel', async ({ page, request }, testInfo) => {
  const endpoint = `${backend}/api/doc`
  await page.emulateMedia({ reducedMotion: 'reduce' })
  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await login(page, await createAccount(request))
    const create = page.getByRole('button', { name: /新建文档$/ })
    const recovery = page.getByRole('region', { name: '待确认的创建' })
    const recent = page.getByRole('heading', { name: '最近文档' })
    await expect(page.getByText('新建一篇文档，或请同伴与你共享文档。')).toBeVisible()
    const held = Promise.withResolvers()
    const sent = Promise.withResolvers()
    const created = Promise.withResolvers()
    await page.route(endpoint, async route => {
      sent.resolve(route.request().headers()['idempotency-key'])
      await held.promise
      const response = await route.fetch()
      const body = await response.json()
      created.resolve(body)
      await route.fulfill({ response, status: 503, json: { code: 503, message: '未收到创建确认' } })
    }, { times: 1 })

    let firstRequestId, firstDocumentId
    try {
      await create.press('Enter')
      firstRequestId = await sent.promise
      expect(firstRequestId).toMatch(/^[0-9a-f-]{36}$/)
      await expect(create).toBeFocused()
      await expect(create).toHaveAttribute('aria-busy', 'true')
      await page.screenshot({ path: testInfo.outputPath(`create-pending-${width}.png`) })
      await expect(recovery).toHaveCount(0)
      await expect(recent).toBeInViewport({ ratio: 1 })
      held.resolve()
      const original = await created.promise
      expect(original.code).toBe(0)
      firstDocumentId = original.data.id
      await expect(page.getByText(/创建结果未确认/)).toBeVisible()
      const confirm = recovery.getByRole('button', { name: '确认原创建' })
      await expect(confirm).toHaveCount(1)
      await expect(confirm).toBeEnabled()
      await expect(create).toBeFocused()
      await page.screenshot({ path: testInfo.outputPath(`create-unconfirmed-${width}.png`) })
    } finally {
      held.resolve()
      await page.unrouteAll({ behavior: 'wait' })
    }

    const otherTab = await page.context().newPage()
    const nextHeld = Promise.withResolvers()
    const nextSent = Promise.withResolvers()
    try {
      await otherTab.setViewportSize({ width, height })
      await otherTab.emulateMedia({ reducedMotion: 'reduce' })
      await otherTab.goto('/docs')
      const otherRecovery = otherTab.getByRole('region', { name: '待确认的创建' })
      const confirm = otherRecovery.getByRole('button', { name: '确认原创建' })
      await expect(confirm).toBeEnabled()
      await otherTab.route(endpoint, async route => {
        nextSent.resolve(route.request().headers()['idempotency-key'])
        await nextHeld.promise
        await route.continue()
      }, { times: 1 })
      const newDocument = otherTab.getByRole('button', { name: /新建文档$/ })
      await newDocument.press('Enter')
      const nextRequestId = await nextSent.promise
      expect(nextRequestId).toMatch(/^[0-9a-f-]{36}$/)
      expect(nextRequestId).not.toBe(firstRequestId)
      await expect(newDocument).toHaveAttribute('aria-busy', 'true')
      await expect(confirm).toHaveCount(1)
      await expect(confirm).toBeDisabled()
      nextHeld.resolve()
      await expect(editor(otherTab)).toBeFocused()
      const newDocumentId = Number(new URL(otherTab.url()).pathname.split('/').at(-1))
      expect(newDocumentId).toBeGreaterThan(0)
      expect(newDocumentId).not.toBe(firstDocumentId)
      await otherTab.keyboard.insertText('从文档列表继续写作')
      await expect(saved(otherTab)).toHaveText('所有修改已保存')
      await otherTab.getByRole('button', { name: '返回文档列表' }).press('Enter')
      await expect(otherTab.locator(`[data-document-id="${newDocumentId}"]`)).toBeFocused()
      await expect(confirm).toBeEnabled()
      const receipt = otherTab.waitForResponse(response => response.url() === `${endpoint}/creation-requests/${firstRequestId}`
        && response.request().method() === 'GET')
      await confirm.press('Enter')
      const confirmed = await (await receipt).json()
      expect(confirmed.code).toBe(0)
      expect(confirmed.data.id).toBe(firstDocumentId)
      await expect(otherTab).toHaveURL(new RegExp(`/docs/${firstDocumentId}\\?`))
      await expect(recovery).toHaveCount(0)
    } finally {
      nextHeld.resolve()
      await otherTab.unrouteAll({ behavior: 'wait' })
      await otherTab.close()
    }
  }
})

test('checking a pending creation keeps keyboard access to the result without stealing a later focus', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const panel = page.getByRole('region', { name: '待确认的创建' })
  const confirm = panel.getByRole('button', { name: '确认原创建' })
  const result = page.getByRole('region', { name: '创建核对结果' })
  const status = result.getByRole('status')
  const trash = status.getByRole('link', { name: '查看回收站' })
  async function unconfirmed(from, accepted) {
    await page.goto('/home')
    let id
    await page.route(backend + '/api/doc', async route => {
      if (accepted) id = (await (await route.fetch()).json()).data.id
      await route.fulfill({ status: 503, json: { code: 503, message: '未收到创建确认' } })
    }, { times: 1 })
    await page.getByRole('button', { name: '新建文档', exact: true }).press('Enter')
    await expect(confirm).toBeEnabled()
    if (accepted) {
      const deleted = await request.delete(backend + '/api/doc/' + id, { headers: { Authorization: 'Bearer ' + token } })
      expect((await deleted.json()).code).toBe(0)
    }
    await page.goto(from)
    await expect(confirm).toBeEnabled()
    return id
  }

  for (const [width, from] of [[1280, '/home'], [320, '/docs'], [320, '/home']]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 850 })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    const id = await unconfirmed(from, true)
    await confirm.press('Enter')
    await expect(trash).toBeFocused()
    await expect(panel).toHaveCount(0)
    if (from === '/home') await expect(page.getByRole('heading', { name: '最近文档' })).toBeInViewport({ ratio: 1 })
    await expect(status).toContainText('#' + id)
    await expect(status).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/trash$/)

    await unconfirmed(from, false)
    await confirm.press('Enter')
    const end = panel.getByRole('button', { name: '结束本次等待' })
    await expect(end).toBeVisible()
    await expect(confirm).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(end).toBeFocused()
    const keep = page.getByRole('button', { name: '继续保留' })
    await page.keyboard.press('Enter')
    await expect(keep).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(end).toBeFocused()
    await expect(keep).toBeHidden()
    await page.keyboard.press('Enter')
    await expect(keep).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: '结束等待', exact: true })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(result).toBeFocused()
    await expect(panel).toHaveCount(0)
    await expect(status).toContainText('已结束等待')
    await expect(status).toBeInViewport({ ratio: 1 })
    const headerBottom = await page.locator('.workspace-header').evaluate(el => el.getBoundingClientRect().bottom)
    expect((await status.boundingBox()).y).toBeGreaterThan(headerBottom)
    await page.keyboard.press('Tab')
    await expect(from === '/home' ? page.getByRole('link', { name: '全部文档', exact: true })
      : page.getByRole('radio', { name: '全部', exact: true })).toBeFocused()
  }

  await unconfirmed('/docs', true)
  const hold = Promise.withResolvers()
  const filter = page.getByRole('textbox', { name: '按文档标题筛选' })
  let checks = 0
  await page.route('**/api/doc/creation-requests/*', async route => {
    checks++
    await hold.promise
    await route.continue()
  })
  try {
    await confirm.press('Enter')
    await expect(confirm).toHaveAttribute('aria-busy', 'true')
    await expect(confirm).toBeFocused()
    await expect(result).toHaveCount(0)
    await page.keyboard.press('Enter')
    await filter.fill('访谈')
  } finally { hold.resolve() }
  await expect(trash).toBeVisible()
  expect(checks).toBe(1)
  await expect(filter).toBeFocused()
  await expect(filter).toHaveValue('访谈')
  await expect(filter).toBeInViewport({ ratio: 1 })

  // A separate unreadable entry still needs the review panel after this receipt is resolved.
  await unconfirmed('/docs', true)
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find(name => name.startsWith('copage-document-create:v1:'))
    localStorage.setItem(key.slice(0, key.lastIndexOf(':') + 1) + 'broken', '{bad-json')
  })
  await page.reload()
  const warning = panel.getByText(/1 份创建记录无法读取/)
  await expect(warning).toBeVisible()
  await confirm.press('Enter')
  await expect(trash).toBeFocused()
  await expect(confirm).toHaveCount(0)
  await expect(warning).toBeVisible()
  await expect(panel.getByRole('button', { name: '刷新记录' })).toBeEnabled()
})

test('remote edits adjust both ends of a local selection before formatting or typing', async ({ page, request }, testInfo) => {
  await login(page, await createAccount(request, '校刊主编'))
  const collaborator = await createAccount(request, '同伴编辑')
  const otherBrowser = await chromium.launch({ channel: testInfo.project.use.channel })
  const selected = () => page.evaluate(() => window.getSelection().toString())
  try {
    const peer = await otherBrowser.newPage({ baseURL: process.env.COPAGE_E2E_FRONTEND_ORIGIN })
    await login(peer, collaborator)
    for (const [width, height] of [[1280, 850], [320, 640]]) {
      for (const tab of [page, peer]) await tab.setViewportSize({ width, height })
      await page.goto('/home')
      const id = await createDocument(page)
      await append(page, '会议安排请确认。')
      await grantEditor(page, request, id, collaborator.username)
      await peer.goto(`/docs/${id}`)
      await expect(saved(peer)).toHaveText('所有修改已保存')
      await editor(page).press('Control+Home')
      for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowRight')
      expect(await selected()).toBe('会议安排')

      await editor(peer).press('Control+Home')
      await peer.keyboard.press('ArrowRight')
      await peer.keyboard.press('Delete')
      await expect(editor(page)).toHaveText('会安排请确认。')
      expect(await selected()).toBe('会安排')
      await peer.keyboard.insertText('场')
      await expect(editor(page)).toHaveText('会场安排请确认。')
      expect(await selected()).toBe('会场安排')
      await peer.keyboard.press('Backspace')
      await expect(editor(page)).toHaveText('会安排请确认。')
      await page.keyboard.press('Control+b')
      for (const tab of [page, peer]) await expect(editor(tab).locator('strong')).toHaveText('会安排')
      await page.reload()
      await expect(saved(page)).toHaveText('所有修改已保存')
      await expect(editor(page).locator('strong')).toHaveText('会安排')

      for (const tab of [page, peer]) {
        await editor(tab).press('Control+Home')
        for (let i = 0; i < 3; i++) await tab.keyboard.press('Shift+ArrowRight')
      }
      expect(await selected()).toBe('会安排')
      await peer.keyboard.press('Delete')
      await expect(editor(page)).toHaveText('请确认。')
      expect(await selected()).toBe('')
      await page.keyboard.insertText('时间')
      await expect(editor(peer)).toHaveText('时间请确认。')
    }
  } finally {
    await otherBrowser.close()
  }
})

test('browser composition preserves the text while another author edits', async ({ page, context, request }, testInfo) => {
  await login(page, await createAccount(request, '校刊主编'))
  const collaborator = await createAccount(request, '同伴编辑')
  // A separate browser lets the collaborator type without taking focus from the composing page.
  const otherBrowser = await chromium.launch({ channel: testInfo.project.use.channel })
  const messages = []
  page.on('websocket', socket => socket.on('framereceived', frame => {
    if (typeof frame.payload === 'string') {
      const message = JSON.parse(frame.payload)
      if (message.type === 'op') messages.push(message)
    }
  }))
  const wire = await context.newCDPSession(page)
  try {
    const peer = await otherBrowser.newPage({ baseURL: process.env.COPAGE_E2E_FRONTEND_ORIGIN })
    await login(peer, collaborator)
    for (const [width, height] of [[1280, 850], [320, 640]]) {
      await page.setViewportSize({ width, height })
      await peer.setViewportSize({ width, height })
      await page.goto('/home')
      const id = await createDocument(page)
      const original = '校刊交接先核对标题。'
      const addition = ' 同伴补记' + width
      await append(page, original)
      await grantEditor(page, request, id, collaborator.username)
      await peer.goto(`/docs/${id}`)
      await expect(editor(peer)).toHaveText(original)
      await expect(saved(peer)).toHaveText('所有修改已保存')

      const selectionEvents = await editor(page).evaluateHandle(node => {
        const events = []
        for (const type of ['compositionstart', 'compositionupdate', 'compositionend']) {
          node.addEventListener(type, event => events.push({ type, data: event.data, trusted: event.isTrusted }))
        }
        return events
      })
      await editor(page).press('Control+Home')
      await wire.send('Input.imeSetComposition', { text: 'bianji', selectionStart: 6, selectionEnd: 6 })
      await expect(editor(page)).toHaveText('bianji' + original)
      await expect(saved(page)).toHaveText('正在输入')
      await expect(editor(peer)).toHaveText(original)
      await append(peer, addition)
      await expect.poll(() => messages.some(message => JSON.stringify(message).includes(addition))).toBe(true)
      await expect(editor(page)).toHaveText('bianji' + original)
      await expect(saved(page)).toHaveText('正在输入')
      await page.screenshot({ path: testInfo.outputPath(`composing-${width}.png`) })

      await wire.send('Input.imeSetComposition', { text: 'bianjibu', selectionStart: 8, selectionEnd: 8 })
      await expect(editor(page)).toHaveText('bianjibu' + original)
      await wire.send('Input.insertText', { text: '编辑部：' })
      await expect(saved(page)).toHaveText('所有修改已保存')
      const savedText = '编辑部：' + original + addition
      await expect(editor(page)).toHaveText(savedText)
      await expect(editor(peer)).toHaveText(savedText)
      const events = await selectionEvents.jsonValue()
      expect(events[0]).toMatchObject({ type: 'compositionstart', trusted: true })
      expect(events).toContainEqual({ type: 'compositionupdate', data: 'bianjibu', trusted: true })
      expect(events.at(-1)).toMatchObject({ type: 'compositionend', data: '编辑部：' })
      await page.screenshot({ path: testInfo.outputPath(`committed-${width}.png`) })
      await page.reload()
      await expect(saved(page)).toHaveText('所有修改已保存')
      await expect(editor(page)).toHaveText(savedText)
      await selectionEvents.dispose()
    }
  } finally {
    await Promise.all([wire.detach(), otherBrowser.close()])
  }
})

test('the document capacity warning stays with writing at the end of a long draft', async ({ page, request }) => {
  await login(page, await createAccount(request))
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const limit = 2 * 1024 * 1024
  const bytes = text => Buffer.byteLength(JSON.stringify({ ops: [{ insert: text }] }))
  const line = '一行合成容量测试志愿者纪要。'.repeat(55) + '\n'
  const tail = '末段容量复核：'
  const ending = tail + '\n'
  const lineCount = Math.floor((limit - bytes(ending) - 3) / (bytes(line) - bytes('')))
  const prefix = line.repeat(lineCount)
  const nearCapacity = prefix + 'x'.repeat(limit - bytes(prefix + ending) - 3) + ending
  expect(bytes(nearCapacity)).toBe(limit - 3)
  const warning = page.getByRole('alert').filter({ hasText: /正文会超过 2 MiB/ })
  const paste = async text => {
    await page.evaluate(value => navigator.clipboard.writeText(value), text)
    await page.keyboard.press('Control+v')
  }

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    const headers = { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() }
    const imported = await request.post(`${backend}/api/doc/import`, { headers, multipart: {
      file: { name: '编辑部容量复核.txt', mimeType: 'text/plain', buffer: Buffer.from(nearCapacity) },
    } })
    const result = await imported.json()
    expect(result.code).toBe(0)
    const id = result.data.id
    await page.setViewportSize({ width, height })
    await page.goto('/docs/' + id)
    await expect(saved(page)).toHaveText('所有修改已保存', { timeout: 30_000 })
    await editor(page).focus()
    await page.keyboard.press('Control+End')
    await page.keyboard.insertText('中')
    await expect(editor(page).getByText(new RegExp(tail + '中$'))).toBeVisible()
    await expect(saved(page)).toHaveText('所有修改已保存', { timeout: 30_000 })
    const before = await page.evaluate(() => window.scrollY)

    await page.keyboard.insertText('字')
    await expect(warning).toHaveCount(1)
    await expect(warning).toBeInViewport({ ratio: 1 })
    await expect(editor(page)).toBeFocused()
    await expect.poll(() => page.evaluate(() => {
      const selection = document.getSelection()
      const caret = selection?.getRangeAt(0).getBoundingClientRect()
      const tools = document.querySelector('.editor-format-controls').getBoundingClientRect()
      return Boolean(caret && caret.top >= tools.bottom && caret.bottom <= window.innerHeight &&
        selection.isCollapsed && selection.anchorOffset === selection.anchorNode.length)
    })).toBe(true)
    expect(Math.abs(await page.evaluate(() => window.scrollY) - before)).toBeLessThan(height)
    await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)

    await paste('字')
    await expect(warning).toHaveText(/粘贴后正文会超过 2 MiB/)
    await expect(warning).toBeInViewport({ ratio: 1 })
    await expect(editor(page)).toBeFocused()
    await page.keyboard.press('Shift+ArrowLeft')
    await expect.poll(() => page.evaluate(() => document.getSelection()?.toString())).toBe('中')
    await paste('甲乙')
    await expect(warning).toHaveCount(1)
    await expect(warning).toBeInViewport({ ratio: 1 })
    await expect.poll(() => page.evaluate(() => document.getSelection()?.toString())).toBe('中')
    await expect(editor(page).getByText(new RegExp(tail + '中$'))).toBeVisible()
    await paste('甲')
    await expect(warning).toHaveCount(0)
    await expect(editor(page).getByText(new RegExp(tail + '甲$'))).toBeVisible()

    await page.keyboard.press('Backspace')
    await expect(warning).toHaveCount(0)
    await expect(editor(page).getByText(new RegExp(tail + '$'))).toBeVisible()
    await page.keyboard.insertText('甲')
    await expect(editor(page).getByText(new RegExp(tail + '甲$'))).toBeVisible()
    await expect(saved(page)).toHaveText('所有修改已保存', { timeout: 30_000 })
    const detail = await request.get(`${backend}/api/doc/${id}`, { headers })
    const stored = await detail.json()
    expect(stored.data.content.ops[0].insert.endsWith(tail + '甲\n')).toBe(true)
    expect(Buffer.byteLength(JSON.stringify(stored.data.content))).toBe(limit)
    await page.reload()
    await expect(editor(page).getByText(new RegExp(tail + '甲$'))).toBeVisible()
    await expect(warning).toHaveCount(0)
  }
})

test('keyboard creation starts writing without jumping away from a control during sync', async ({ page, request }) => {
  await login(page, await createAccount(request))
  for (const [width, source, key] of [[1280, '/home', 'Enter'], [320, '/docs', 'Space']]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 850 })
    await page.goto(source)
    await page.getByRole('button', { name: '新建文档', exact: true }).press(key)
    await expect(editor(page)).toBeFocused()
    await page.keyboard.insertText('Keyboard-created document ' + width)
    await expect(saved(page)).toHaveText('所有修改已保存')
    await page.keyboard.press('Shift+Tab')
    await expect(editor(page)).not.toBeFocused()
    await page.reload()
    await expect(saved(page)).toHaveText('所有修改已保存')
    await expect(editor(page)).toHaveText('Keyboard-created document ' + width)
    await expect(editor(page)).not.toBeFocused()
  }

  let releaseSync
  const heldSync = new Promise(resolve => { releaseSync = resolve })
  await page.routeWebSocket('**/ws/collab', socket => {
    const server = socket.connectToServer()
    server.onMessage(async frame => {
      if (JSON.parse(frame).type === 'sync') await heldSync
      socket.send(frame)
    })
  })
  await page.goto('/home')
  await page.getByRole('button', { name: '新建文档', exact: true }).press('Enter')
  const back = page.getByRole('button', { name: '返回工作台' })
  try {
    await expect(back).toBeVisible()
    await page.keyboard.press('Tab')
    await expect(back).toBeFocused()
  } finally {
    releaseSync()
  }
  await expect(saved(page)).toHaveText('所有修改已保存')
  await expect(back).toBeFocused()
})

test('name a new document from the editor title on desktop and narrow screens', async ({ page, request }) => {
  await login(page, await createAccount(request))

  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 850 })
    await page.getByRole('button', { name: '新建文档' }).press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')
    await page.getByRole('button', { name: '命名文档', exact: true }).press('Enter')
    const field = page.getByRole('textbox', { name: '文档标题' })
    await expect(field).toBeFocused()
    expect(await field.evaluate(input => input.value.slice(input.selectionStart, input.selectionEnd))).toBe('未命名文档')
    const documentTitle = '写作计划 ' + width
    await page.keyboard.insertText(documentTitle)
    await field.press('Enter')
    await expect(title(page)).toHaveText(documentTitle)
    await expect(page.getByRole('button', { name: '查看完整标题：' + documentTitle })).toBeFocused()
    await page.getByRole('button', { name: '返回工作台' }).click()
    await expect(page.getByRole('link', { name: new RegExp(documentTitle) })).toBeVisible()
  }
})

test('a stale rename preserves the draft and keeps title review keyboard accessible', async ({ page, browser, request }, testInfo) => {
  const owner = await createAccount(request)
  const editorAccount = await createAccount(request)
  await login(page, owner)
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const headers = { Authorization: `Bearer ${token}` }
  const peerContext = await browser.newContext({ baseURL: new URL(page.url()).origin })
  const peer = await peerContext.newPage()
  let holdMetadata = false
  await peer.routeWebSocket('**/ws/collab', socket => {
    const server = socket.connectToServer()
    server.onMessage(frame => {
      if (!holdMetadata || JSON.parse(frame).type !== 'metadata') socket.send(frame)
    })
  })
  const initial = '校园阅读节｜执行方案'
  const savedByOwner = '校园阅读节｜馆内场次'
  const peerDraft = '校园阅读节｜现场接待'

  try {
    await login(peer, editorAccount)
    for (const width of [1280, 320]) {
      await peer.setViewportSize({ width, height: width === 320 ? 480 : 850 })
      const created = await request.post(`${backend}/api/doc`, {
        headers: { ...headers, 'Idempotency-Key': randomUUID() }, data: { title: initial },
      })
      const document = await created.json()
      expect(document.code).toBe(0)
      const id = document.data.id
      await grantEditor(page, request, id, editorAccount.username)
      holdMetadata = width === 1280
      for (const tab of [page, peer]) {
        await tab.goto(`/docs/${id}`)
        await expect(saved(tab)).toHaveText('所有修改已保存')
        await tool(tab, '重命名')
      }
      const dialog = peer.getByRole('dialog', { name: '重命名文档' })
      const field = dialog.getByRole('textbox', { name: '文档标题' })
      const confirm = dialog.getByRole('button', { name: /^确\s*定$/ })
      const conflict = dialog.getByText(/文档标题已在别处更新/)
      await field.fill(peerDraft)
      const authorDialog = page.getByRole('dialog', { name: '重命名文档' })
      await authorDialog.getByRole('textbox', { name: '文档标题' }).fill(savedByOwner)
      await authorDialog.getByRole('button', { name: /^确\s*定$/ }).press('Enter')
      await expect(title(page)).toHaveText(savedByOwner)

      if (holdMetadata) {
        await expect(confirm).toBeEnabled()
        const response = peer.waitForResponse(reply => new URL(reply.url()).pathname === `/api/doc/${id}` && reply.request().method() === 'PUT')
        await confirm.press('Enter')
        const rejected = await response
        expect(rejected.status()).toBe(409)
        expect((await rejected.json()).code).toBe(40905)
        expect(rejected.request().postDataJSON().expectedTitle).toBe(initial)
      }
      await expect(conflict).toBeVisible()
      await expect(field).toHaveValue(peerDraft)
      await expect(confirm).toBeDisabled()
      const stillSaved = await request.get(`${backend}/api/doc/${id}/metadata`, { headers })
      expect((await stillSaved.json()).data.title).toBe(savedByOwner)
      await peer.screenshot({ path: testInfo.outputPath(`rename-conflict-${width}.png`) })

      const check = dialog.getByRole('button', { name: '核对当前标题' })
      await peer.route(url => url.pathname === `/api/doc/${id}/metadata`, route =>
        route.fulfill({ status: 503, json: { code: 503, message: '暂时无法读取标题' } }), { times: 1 })
      await check.press('Enter')
      await expect(dialog.getByText(/当前标题未能核对/)).toBeVisible()
      await expect(check).toBeFocused()
      await expect(field).toHaveValue(peerDraft)
      await expect(confirm).toBeDisabled()
      const heldTitle = Promise.withResolvers()
      await peer.route(url => url.pathname === `/api/doc/${id}/metadata`, async route => {
        await heldTitle.promise
        await route.continue()
      }, { times: 1 })
      try {
        await peer.keyboard.press('Enter')
        await expect(check).toBeFocused()
        await expect(check).toHaveAttribute('aria-busy', 'true')
        await expect(check).toHaveText('正在核对…')
        await expect(dialog.getByText('核对期间可继续编辑草稿。')).toBeVisible()
        await expect(confirm).toBeDisabled()
        await expect(confirm).not.toHaveClass(/ant-btn-loading/)
        await expect(field).toBeEnabled()
        await peer.screenshot({ path: testInfo.outputPath(`rename-review-loading-${width}.png`), animations: 'disabled' })
      } finally {
        heldTitle.resolve()
      }
      await expect(dialog.getByText(/服务器当前标题/)).toContainText(savedByOwner)
      await expect(field).toBeFocused()
      await expect(field).toBeInViewport({ ratio: 1 })
      await peer.screenshot({ path: testInfo.outputPath(`rename-review-result-${width}.png`), animations: 'disabled' })
      await expect(field).toHaveValue(peerDraft)
      if (width === 320) {
        const latestTitle = '校园阅读节｜场地确认'
        const newerRename = await request.put(`${backend}/api/doc/${id}`, { headers,
          data: { title: latestTitle, expectedTitle: savedByOwner } })
        expect((await newerRename.json()).code).toBe(0)
        await expect(check).toBeVisible()
        const nextReview = Promise.withResolvers()
        await peer.route(url => url.pathname === `/api/doc/${id}/metadata`, async route => {
          await nextReview.promise
          await route.continue()
        }, { times: 1 })
        const cancel = dialog.getByRole('button', { name: /^取\s*消$/ })
        try {
          await check.press('Enter')
          await expect(check).toHaveAttribute('aria-busy', 'true')
          await peer.keyboard.press('Tab')
          await expect(field).toBeFocused()
          await peer.keyboard.press('End')
          await peer.keyboard.insertText('待核对')
          await expect(field).toHaveValue(peerDraft + '待核对')
          for (const _ of '待核对') await peer.keyboard.press('Backspace')
          await peer.keyboard.press('Tab')
          await expect(cancel).toBeFocused()
        } finally {
          nextReview.resolve()
        }
        await expect(dialog.getByText(/服务器当前标题/)).toContainText(latestTitle)
        await expect(cancel).toBeFocused()
        await expect(field).toHaveValue(peerDraft)
        await peer.keyboard.press('Tab')
        await expect(confirm).toBeFocused()
      }
      await peer.keyboard.press('Enter')
      await expect(dialog).toBeHidden()
      await expect(title(page)).toHaveText(peerDraft)
      const renamed = await request.get(`${backend}/api/doc/${id}`, { headers })
      const state = (await renamed.json()).data
      expect(state.title).toBe(peerDraft)
      expect(state.revision).toBe(0)
      expect(state.content.ops).toEqual([{ insert: '\n' }])

      if (width === 320) {
        await expect(title(peer)).toHaveText(peerDraft)
        await tool(peer, '重命名')
        const remainingTitle = '校园阅读节｜定稿'
        const changedAgain = await request.put(`${backend}/api/doc/${id}`, { headers,
          data: { title: remainingTitle, expectedTitle: peerDraft } })
        expect((await changedAgain.json()).code).toBe(0)
        await expect(check).toBeVisible()
        const cancelledReview = Promise.withResolvers()
        const checkPath = url => url.pathname === `/api/doc/${id}/metadata`
        await peer.route(checkPath, async route => {
          await cancelledReview.promise
          await route.continue()
        }, { times: 1 })
        try {
          await check.press('Enter')
          await expect(check).toHaveAttribute('aria-busy', 'true')
          await peer.keyboard.press('Escape')
          await expect(dialog).toBeHidden()
          await expect(peer.getByRole('button', { name: '更多文档操作' })).toBeFocused()
        } finally {
          cancelledReview.resolve()
        }
        const unchanged = await request.get(`${backend}/api/doc/${id}/metadata`, { headers })
        expect((await unchanged.json()).data.title).toBe(remainingTitle)
      }
    }
  } finally {
    await peerContext.close()
  }
})

test('built-in template filters and preview stay keyboard accessible on the first screen with reduced motion', async ({ page, request }) => {
  await login(page, await createAccount(request))
  await page.emulateMedia({ reducedMotion: 'reduce' })

  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 850 })
    await page.goto('/home')
    await page.getByRole('link', { name: '从模板开始' }).press('Enter')
    const filters = page.getByRole('radiogroup', { name: '模板分类' })
    await expect(filters).toBeInViewport({ ratio: 1 })
    await expect.poll(() => filters.evaluate(element => getComputedStyle(element, '::before').transitionDuration)).toBe('0s')
    const all = filters.getByRole('radio', { name: '全部' })
    const collaboration = filters.getByRole('radio', { name: '团队协作' })
    await expect(all).toBeChecked()
    await all.press('ArrowRight')
    await expect(collaboration).toBeChecked()
    await expect(collaboration).toBeFocused()
    await expect(page.getByRole('button', { name: '预览并使用学习笔记' })).toHaveCount(0)
    const preview = page.getByRole('button', { name: '预览并使用会议纪要' })
    await expect(preview).toBeInViewport({ ratio: 1 })
    await preview.press('Enter')
    const dialog = page.getByRole('dialog', { name: '使用会议纪要' })
    await expect(dialog.locator('.document-preview .ql-editor')).toBeAttached()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(preview).toBeFocused()
  }
})

test('forced colors keep a selected filter visible after keyboard focus leaves', async ({ page, request }, testInfo) => {
  await login(page, await createAccount(request))
  await createDocument(page)
  await rename(page, '文化节手册')
  const panels = [
    { path: '/templates', group: '模板分类', next: '团队协作', sample: 'templates' },
    { path: '/docs', group: '文档分类', next: '我创建', sample: 'documents' },
  ]
  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ forcedColors: 'active', reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    for (const { path, group, next, sample } of panels) {
      await page.goto(path)
      const filters = page.getByRole('radiogroup', { name: group })
      const all = filters.getByRole('radio', { name: '全部' })
      const selected = filters.getByRole('radio', { name: next })
      await expect(all).toBeChecked()
      await all.press('ArrowRight')
      await expect(selected).toBeChecked()
      await expect(selected).toBeFocused()
      const label = selected.locator('xpath=ancestor::label')
      await expect(label).toBeInViewport({ ratio: 1 })
      await expect(label).toHaveCSS('outline-style', 'solid')
      await expect(label).toHaveCSS('transition-duration', '0s')
      if (sample === 'templates' && width === 320) {
        await page.screenshot({ path: testInfo.outputPath('templates-focus-320.png') })
      }

      await page.keyboard.press('Tab')
      await expect(selected).not.toBeFocused()
      await expect(selected).toBeChecked()
      if (sample === 'templates') {
        await expect(page.getByRole('button', { name: '预览并使用学习笔记' })).toHaveCount(0)
      } else {
        await expect(page.getByRole('region', { name: '文档列表' }).getByRole('link', { name: '文化节手册' })).toBeVisible()
      }
      const colors = await filters.evaluate(control => {
        const current = control.querySelector('input:checked').closest('label')
        const previous = control.querySelector('input:not(:checked)').closest('label')
        const selectedStyle = getComputedStyle(current)
        return {
          foreground: selectedStyle.color,
          background: selectedStyle.backgroundColor,
          inactiveBackground: getComputedStyle(previous).backgroundColor,
          trackBackground: getComputedStyle(control).backgroundColor,
        }
      })
      expect(colors.background).not.toBe(colors.inactiveBackground)
      expect(colors.background).not.toBe(colors.trackBackground)
      expect(colors.foreground).not.toBe(colors.background)
      await page.screenshot({ path: testInfo.outputPath(`${sample}-selected-${width}.png`) })
      await label.hover()
      await expect(label).toHaveCSS('color', colors.foreground)
      await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
    }
  }
})

test('template titles submit once on Enter and stay editable after rejection', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const docId = await createDocument(page)
  const content = '本周的采访安排。'
  await append(page, content)
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const source = await request.post(backend + '/api/personal-templates', {
    headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() },
    data: { docId, name: '选题会记录', category: 'collaboration', description: '' },
  })
  expect((await source.json()).code).toBe(0)
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 850 })
    for (const personal of [false, true]) {
      await page.goto(personal ? '/templates?source=personal' : '/templates')
      await page.getByRole('button', { name: personal ? /预览并使用「选题会记录」/ : '预览并使用会议纪要' }).press('Enter')
      const dialog = page.getByRole('dialog')
      const field = dialog.getByRole('textbox', { name: personal ? '个人模板新文档标题' : '新文档标题', exact: true })
      const create = dialog.getByRole('button', { name: '创建文档', exact: true })
      const endpoint = personal ? /\/api\/personal-templates\/\d+\/documents$/ : /\/api\/doc$/
      const pending = Promise.withResolvers()
      let attempts = 0
      await page.route(endpoint, async route => {
        if (++attempts === 1) {
          await pending.promise
          await route.fulfill({ status: 400, json: { code: 400, message: '请检查标题' } })
        } else await route.continue()
      })
      const name = '周五选题会 ' + width
      try {
        await field.fill('   ')
        await expect(create).toBeDisabled()
        await field.press('Enter')
        await field.fill(name)
        await field.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
        await expect(create).toBeEnabled()
        expect(attempts).toBe(0)
        await field.press('Enter')
        await expect(dialog.getByRole('button', { name: '正在创建…' })).toHaveAttribute('aria-busy', 'true')
        await expect(field).toBeFocused()
        await expect(field).toHaveAttribute('readonly', '')
        await page.keyboard.press('Enter')
        await expect.poll(() => attempts).toBe(1)
      } finally {
        pending.resolve()
      }
      await expect(dialog.getByRole('alert')).toBeVisible()
      await expect(field).toBeFocused()
      await expect(field).toHaveValue(name)
      await field.fill(name + '修订')
      await field.press('Enter')
      await expect(saved(page)).toHaveText('所有修改已保存')
      await expect(page.locator('.editor-title')).toHaveText(name + '修订')
      await expect(editor(page)).toContainText(personal ? content : '会议纪要')
      expect(attempts).toBe(2)
      await page.unroute(endpoint)
    }
  }
})

test('template preview loads on demand and its asset failure stays inside the dialog', async ({ page, request }, testInfo) => {
  await login(page, await createAccount(request))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const previewAsset = url => /^\/assets\/DocumentPreview-[^/]+\.js$/.test(url.pathname)
  const preview = page.getByRole('button', { name: '预览并使用会议纪要' })
  const dialog = page.getByRole('dialog', { name: '使用会议纪要' })
  const field = dialog.getByRole('textbox', { name: '新文档标题' })
  const body = dialog.locator('.document-preview .ql-editor')

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.goto('/templates')
    await expect(preview).toBeVisible()
    const initialPreviewScripts = await page.evaluate(() => performance.getEntriesByType('resource')
      .filter(entry => /\/assets\/DocumentPreview-[^/]+\.js$/.test(new URL(entry.name).pathname)).length)
    expect(initialPreviewScripts).toBe(0)
    const held = Promise.withResolvers()
    const requested = page.waitForRequest(request => previewAsset(new URL(request.url())))
    await page.route(previewAsset, async route => {
      await held.promise
      await route.continue()
    }, { times: 1 })
    try {
      await preview.press('Enter')
      await requested
      const loading = dialog.getByRole('status').filter({ hasText: '正在加载模板预览' })
      await expect(loading).toBeInViewport({ ratio: 1 })
      await expect(field).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await expect(preview).toBeFocused()
      await preview.press('Enter')
      await expect(loading).toBeInViewport({ ratio: 1 })
      await expect(field).toBeFocused()
      await field.fill('我的会议纪要')
      await page.screenshot({ path: testInfo.outputPath(`preview-loading-${width}.png`) })
    } finally {
      held.resolve()
    }
    await expect(body).toBeAttached()
    await expect(field).toBeFocused()
    await expect(field).toHaveValue('我的会议纪要')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(preview).toBeFocused()

    await page.reload()
    const failPreview = route => route.fulfill({ status: 503 })
    await page.route(previewAsset, failPreview)
    try {
      await preview.press('Enter')
      const failure = dialog.getByRole('alert').filter({ hasText: '模板预览加载失败' })
      await expect(failure).toBeInViewport({ ratio: 1 })
      await expect(failure).toContainText('刷新后重试')
      await expect(field).toBeFocused()
      await field.fill('阅读失败时仍可编辑标题')
      await expect(field).toHaveValue('阅读失败时仍可编辑标题')
      await expect(page.getByRole('heading', { name: '选择模板' })).toBeAttached()
      await page.screenshot({ path: testInfo.outputPath(`preview-failure-${width}.png`) })
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await expect(preview).toBeFocused()
    } finally {
      await page.unroute(previewAsset, failPreview)
    }

    await page.reload()
    await preview.press('Enter')
    await expect(body).toBeAttached()
    await page.keyboard.press('Escape')
    await expect(preview).toBeFocused()
  }
})

test('personal template actions distinguish each row and keep keyboard focus on dismissal', async ({ page, request }, testInfo) => {
  await login(page, await createAccount(request))
  const docId = await createDocument(page)
  await append(page, 'Reusable template fixture')
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  for (const name of ['校刊采访记录', '校园场地手记']) {
    const reply = await request.post(`${backend}/api/personal-templates`, {
      headers: { Authorization: `Bearer ${token}` },
      data: { docId, name, description: '', category: 'collaboration' },
    })
    expect(reply.status()).toBe(200)
    expect((await reply.json()).code).toBe(0)
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.goto('/templates?source=personal')
    const preview = page.getByRole('button', { name: /^预览并使用「校刊采访记录」（模板 #\d+）$/ })
    const newestPreview = page.getByRole('button', { name: /^预览并使用「校园场地手记」（模板 #\d+）$/ })
    await expect(newestPreview).toBeVisible()
    const list = page.getByRole('region', { name: '个人模板列表' })
    const refresh = page.getByRole('button', { name: '刷新个人模板' })
    const pendingList = Promise.withResolvers()
    await page.route(url => url.pathname === '/api/personal-templates', async route => {
      await pendingList.promise
      await route.fulfill({ status: 503, json: { code: 503 } })
    }, { times: 1 })
    try {
      await refresh.press('Enter')
      await expect(list).toHaveAttribute('aria-busy', 'true')
      await expect(refresh).toBeFocused()
      await expect(page.getByText('正在加载…')).toBeVisible()
      await page.screenshot({ path: testInfo.outputPath(`personal-list-loading-${width}.png`), animations: 'disabled' })
    } finally {
      pendingList.resolve()
    }
    await expect(page.getByRole('alert')).toContainText('个人模板未能加载')
    await expect(refresh).toBeFocused()
    await page.screenshot({ path: testInfo.outputPath(`personal-list-failure-${width}.png`), animations: 'disabled' })
    await page.getByRole('button', { name: '重试读取' }).press('Enter')
    await expect(list).toHaveAttribute('aria-busy', 'false')
    await expect(newestPreview).toBeInViewport({ ratio: 1 })
    await preview.press('Enter')
    const dialog = page.getByRole('dialog', { name: '使用模板：校刊采访记录' })
    await dialog.getByRole('textbox', { name: '个人模板新文档标题' }).press('Escape')
    await expect(dialog).toBeHidden()
    await expect(preview).toBeFocused()

    await page.keyboard.press('Tab')
    const remove = page.getByRole('button', { name: /^删除模板「校刊采访记录」（模板 #\d+）$/ })
    await expect(remove).toBeFocused()
    await page.keyboard.press('Enter')
    const confirm = page.locator('.document-action-confirm')
    await expect(confirm.getByText('删除模板“校刊采访记录”？', { exact: true })).toBeVisible()
    await confirm.getByRole('button', { name: /^取\s*消$/ }).press('Enter')
    await expect(confirm).toBeHidden()
    await expect(remove).toBeFocused()
    await expect(preview).toBeVisible()
  }
})

test('personal template rereads keep the current keyboard action and draft title', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const source = await createDocument(page)
  const content = '采访提纲与约访记录'
  await append(page, content)
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const name = '校园采访模板'
  const reply = await request.post(`${backend}/api/personal-templates`, {
    headers: { Authorization: `Bearer ${token}` }, data: { docId: source, name, description: '', category: 'collaboration' },
  })
  expect((await reply.json()).code).toBe(0)
  const endpoint = url => /^\/api\/personal-templates\/\d+$/.test(url.pathname)
  const failRead = route => route.fulfill({ status: 503, json: { code: 503, message: '个人模板暂时无法读取' } })
  let reads = 0
  page.on('request', request => { if (endpoint(new URL(request.url()))) reads++ })
  const preview = page.getByRole('button', { name: /^预览并使用「校园采访模板」（模板 #\d+）$/ })
  const dialog = page.getByRole('dialog', { name: '使用模板：' + name })
  const retry = dialog.getByRole('button', { name: '重新读取模板' })
  const loading = dialog.getByRole('status')
  const titleField = dialog.getByRole('textbox', { name: '个人模板新文档标题' })

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.goto('/templates?source=personal')
    await page.route(endpoint, failRead, { times: 1 })
    await expect(preview).toBeEnabled()
    await preview.press('Enter')
    await expect(dialog.getByRole('alert')).toBeVisible()

    for (const failed of [true, false]) {
      const hold = Promise.withResolvers()
      const expected = reads + 1
      await page.route(endpoint, async route => {
        await hold.promise
        if (failed) await failRead(route)
        else await route.continue()
      }, { times: 1 })
      try {
        await retry.press('Enter')
        await expect(loading).toHaveText('正在读取模板内容…')
        await expect(loading).toBeInViewport({ ratio: 1 })
        await expect(retry).toBeFocused()
        await expect(retry).toHaveAttribute('aria-disabled', 'true')
        await expect.poll(() => reads).toBe(expected)
        await page.keyboard.press('Enter')
      } finally {
        hold.resolve()
      }
      await expect(retry).toBeEnabled()
      await expect(retry).toBeFocused()
      await expect(failed ? dialog.getByRole('alert') : dialog.getByText(content)).toBeVisible()
      expect(reads).toBe(expected)
    }
    await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
    await page.keyboard.press('Tab')
    await expect(titleField).toBeFocused()
    await expect(titleField).toHaveValue(name)
    await titleField.fill('约访记录 · 下一期')

    const pending = Promise.withResolvers()
    await page.route(endpoint, async route => { await pending.promise; await route.continue() }, { times: 1 })
    try {
      await page.keyboard.press('Shift+Tab')
      await expect(retry).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(loading).toBeVisible()
      await page.keyboard.press('Tab')
      await expect(titleField).toBeFocused()
    } finally {
      pending.resolve()
    }
    await expect(titleField).toHaveValue('约访记录 · 下一期')
    await expect(dialog.getByText(content)).toBeVisible()
    await expect(titleField).toBeFocused()
    if (width === 1280) {
      await page.keyboard.press('Escape')
      await expect(preview).toBeFocused()
    } else {
      await dialog.getByRole('button', { name: '创建文档', exact: true }).press('Enter')
      await expect(page).toHaveURL(/\/docs\/\d+/)
      expect(new URL(page.url()).pathname).not.toBe(`/docs/${source}`)
      await expect(title(page)).toHaveText('约访记录 · 下一期')
      await expect(editor(page)).toHaveText(content)
    }
  }
})

test('same-name personal templates identify the exact preview and deletion target', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const headers = { Authorization: `Bearer ${token}` }
  const name = '周刊整理模板'
  const sources = []
  for (const content of ['本周采访约访安排', '本周选题校对记录']) {
    const imported = await request.post(`${backend}/api/doc/import`, {
      headers: { ...headers, 'Idempotency-Key': randomUUID() }, multipart: {
        file: { name: `${content}.txt`, mimeType: 'text/plain', buffer: Buffer.from(content + '\n') },
      },
    })
    const result = await imported.json()
    expect(result.code).toBe(0)
    sources.push({ docId: result.data.id, content })
  }

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    const templates = []
    for (const { docId, content } of sources) {
      const response = await request.post(`${backend}/api/personal-templates`, {
        headers, data: { docId, name, description: '', category: 'collaboration' },
      })
      const result = await response.json()
      expect(result.code).toBe(0)
      templates.push({ id: result.data.id, content })
    }
    const [keep, target] = templates
    expect(keep.id).not.toBe(target.id)
    await page.setViewportSize({ width, height })
    await page.goto('/templates?source=personal')
    for (const { id, content } of templates) {
      const preview = page.getByRole('button', { name: `预览并使用「${name}」（模板 #${id}）`, exact: true })
      await expect(preview).toBeEnabled()
      await expect(page.getByText(`模板 #${id}`, { exact: true })).toBeVisible()
      await preview.press('Enter')
      const dialog = page.getByRole('dialog', { name: '使用模板：' + name })
      await expect(dialog.getByText(`模板 #${id}`, { exact: true })).toBeVisible()
      await expect(dialog.getByText(content, { exact: true })).toBeVisible()
      await dialog.getByRole('textbox', { name: '个人模板新文档标题' }).press('Escape')
      await expect(preview).toBeFocused()
    }
    await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
    const remove = page.getByRole('button', { name: `删除模板「${name}」（模板 #${target.id}）`, exact: true })
    const confirmation = page.locator('.document-action-confirm:visible')
    await remove.press('Enter')
    await expect(confirmation.getByText(`模板 #${target.id}`, { exact: true })).toBeVisible()
    await expect(confirmation.getByText(`模板 #${keep.id}`, { exact: true })).toHaveCount(0)
    const confirmDelete = confirmation.getByRole('button', { name: '删除模板', exact: true })
    await expect(confirmDelete).toBeInViewport({ ratio: 1 })
    await confirmation.getByRole('button', { name: /^取\s*消$/ }).press('Enter')
    await expect(confirmation).toBeHidden()
    await expect(remove).toBeFocused()

    await remove.press('Enter')
    await confirmDelete.press('Enter')
    await expect(page.getByText(`模板 #${target.id} 已删除，原文档保留`, { exact: true })).toBeVisible()
    await expect(remove).toHaveCount(0)
    await expect(page.getByRole('button', { name: `预览并使用「${name}」（模板 #${keep.id}）`, exact: true })).toBeVisible()
    const listing = await request.get(`${backend}/api/personal-templates`, { headers })
    const { data } = await listing.json()
    expect(data.list.some(item => item.id === keep.id)).toBe(true)
    expect(data.list.some(item => item.id === target.id)).toBe(false)
    for (const { docId, content } of sources) {
      const response = await request.get(`${backend}/api/doc/${docId}`, { headers })
      const result = await response.json()
      expect(result.data.content.ops[0].insert).toBe(content + '\n')
    }
  }
})

test('opening group members keeps the list and invitation inbox available', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const groups = []
  for (const name of ['写作小组', '校对小组']) {
    const reply = await request.post(`${backend}/api/groups`, {
      headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() },
      data: { name, description: '协作验收用资料' },
    })
    expect(reply.status()).toBe(200)
    const { code, data } = await reply.json()
    expect(code).toBe(0)
    groups.push({ name, id: data.id })
  }

  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 760 })
    await page.goto('/groups')
    const directory = page.getByRole('region', { name: '我加入的小组', exact: true })
    const groupButton = name => directory.getByRole('button', { name: `查看成员「${name}」`, exact: true })
    const [writing, review] = groups
    const writingButton = groupButton(writing.name)
    const reviewButton = groupButton(review.name)
    await expect(writingButton).toBeEnabled()
    await expect(writingButton).toHaveAccessibleDescription(`创建者 · 小组 #${writing.id} · 1 位成员`)
    await expect(writingButton.locator('.workspace-directory-copy')).toHaveCSS('display', 'grid')
    await expect(page.getByText('暂无待处理邀请')).toBeVisible()

    const requests = []
    const recordResources = req => {
      const path = new URL(req.url()).pathname
      if (req.method() === 'GET' && path.startsWith('/api/groups')) requests.push(path)
    }
    page.on('request', recordResources)
    let releaseWriting
    const holdWriting = new Promise(resolve => { releaseWriting = resolve })
    const writingPath = `**/api/groups/${writing.id}`
    await page.route(writingPath, async route => {
      await holdWriting
      await route.continue()
    })
    await page.route(`**/api/groups/${review.id}`, route => route.fulfill({
      status: 503,
      json: { code: 503, message: '暂时无法读取小组资料' },
    }), { times: 1 })

    try {
      await writingButton.press('Enter')
      await expect(writingButton).toHaveAttribute('aria-expanded', 'true')
      await expect(reviewButton).toBeEnabled()
      await expect(page.getByRole('region', { name: '小组资料' }).getByRole('heading')).not.toBeFocused()
    } finally {
      releaseWriting()
    }
    const writingHeading = page.getByRole('heading', { name: writing.name, exact: true, level: 3 })
    await expect(writingHeading).toBeFocused()
    await expect(writingHeading).toBeInViewport()
    const writingDetail = page.getByRole('region', { name: writing.name, exact: true })
    const members = writingDetail.getByRole('region', { name: '成员名单', exact: true })
    const invitations = writingDetail.getByRole('region', { name: '邀请成员', exact: true })
    await expect(members.getByRole('listitem')).toHaveCount(1)
    expect((await members.boundingBox()).y).toBeLessThan((await invitations.boundingBox()).y)
    await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
    const returnToList = writingDetail.getByRole('button', { name: '返回小组列表', exact: true })
    if (width === 320) {
      const source = page.url()
      await returnToList.press('Enter')
      const listTitle = directory.getByRole('heading', { name: '我加入的小组', exact: true })
      await expect(listTitle).toBeFocused()
      await expect(listTitle).toBeInViewport({ ratio: 1 })
      await expect(writingButton).toHaveAttribute('aria-expanded', 'true')
      await expect(page).toHaveURL(source)
    } else {
      const listBounds = await directory.boundingBox()
      const detailBounds = await writingDetail.boundingBox()
      expect(listBounds.x + listBounds.width).toBeLessThan(detailBounds.x)
      await expect(returnToList).toBeHidden()
    }
    await page.unroute(writingPath)

    await reviewButton.press('Enter')
    const fallback = page.getByRole('region', { name: '小组资料' })
    await expect(fallback.getByRole('heading')).toBeFocused()
    await expect(fallback.getByRole('alert')).toBeVisible()
    await expect(writingButton).toBeEnabled()
    await expect(writingHeading).toHaveCount(0)
    const retryDetail = fallback.getByRole('button', { name: '重试小组资料' })
    await page.keyboard.press('Tab')
    await expect(retryDetail).toBeFocused()
    await retryDetail.press('Enter')
    const reviewDetail = page.getByRole('region', { name: review.name })
    await expect(reviewDetail.getByText('我的角色：创建者')).toBeVisible()
    await expect(reviewDetail.getByText('没有待接受邀请')).toBeVisible()
    await expect(reviewButton).toHaveAttribute('aria-expanded', 'true')
    expect(requests).toEqual([
      `/api/groups/${writing.id}`,
      `/api/groups/${review.id}`,
      `/api/groups/${review.id}`,
    ])
    page.off('request', recordResources)

    const filter = page.getByRole('textbox', { name: '筛选小组名称或简介' })
    await filter.fill('无匹配的小组名称')
    await filter.press('Enter')
    await expect(page.getByText('没有匹配的小组，请调整关键词或清除筛选')).toBeVisible()
    await expect(reviewDetail).toHaveCount(0)
    await page.getByRole('button', { name: '清除小组筛选' }).press('Enter')
    await expect(writingButton).toBeEnabled()
    await expect(reviewButton).toBeEnabled()

    const refreshed = page.waitForResponse(response => new URL(response.url()).pathname === '/api/groups')
    await page.getByRole('button', { name: '刷新小组', exact: true }).press('Enter')
    expect((await refreshed).ok()).toBe(true)
    await page.goto(`/groups?page=8&group=${writing.id}`)
    await expect(page).toHaveURL(url => url.searchParams.get('page') === '1' &&
      url.searchParams.get('group') === String(writing.id))
    await expect(writingHeading).toBeVisible()
    await expect(writingButton).toBeEnabled()
  }
})

test('retrying group invitations keeps the keyboard in the inbox and reaches a real invitation', async ({ page, browser, request }, testInfo) => {
  const invited = await createAccount(request)
  const owner = await createAccount(request)
  const ownerPage = await browser.newPage({ baseURL: process.env.COPAGE_E2E_FRONTEND_ORIGIN })
  let token
  try {
    await login(ownerPage, owner)
    token = await ownerPage.evaluate(() => localStorage.getItem('collab-token'))
  } finally {
    await ownerPage.close()
  }
  const authorization = { Authorization: `Bearer ${token}` }
  const path = url => url.pathname === '/api/groups/invitations'
  const failInbox = route => route.fulfill({ status: 503, json: { code: 503, message: '暂时无法读取邀请' } })
  const inbox = page.getByRole('region', { name: '收到的邀请' })
  const refresh = inbox.getByRole('button', { name: '刷新邀请' })
  const retry = inbox.getByRole('button', { name: '重试邀请' })
  const error = inbox.getByRole('alert')
  await login(page, invited)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const invitedToken = await page.evaluate(() => localStorage.getItem('collab-token'))
  for (const title of ['书店开放时间', '校刊编务计划', '周末走访手记']) {
    const response = await request.post(backend + '/api/doc', {
      headers: { Authorization: 'Bearer ' + invitedToken, 'Idempotency-Key': randomUUID() }, data: { title },
    })
    expect((await response.json()).code).toBe(0)
  }
  const reminder = page.getByRole('region', { name: '小组邀请提醒' })

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    const name = '校刊协作预演 ' + width
    const created = await request.post(`${backend}/api/groups`, {
      headers: { ...authorization, 'Idempotency-Key': randomUUID() }, data: { name, description: '隔离协作验收' },
    })
    const group = await created.json()
    expect(group.code).toBe(0)
    const sent = await request.post(`${backend}/api/groups/${group.data.id}/invitations`, {
      headers: authorization, data: { username: invited.username },
    })
    expect((await sent.json()).code).toBe(0)

    await test.step('a late invitation leaves the recent document under the pointer', async () => {
      const overview = Promise.withResolvers()
      await page.route('**/api/workspace/overview', async route => {
        await overview.promise
        await route.continue()
      }, { times: 1 })
      try {
        await page.goto('/home')
        const row = page.getByRole('link', { name: '书店开放时间', exact: true })
        const create = page.getByRole('button', { name: '新建文档', exact: true })
        await expect(row).toBeInViewport({ ratio: 1 })
        await row.focus()
        const id = await row.getAttribute('data-document-id')
        const box = await row.boundingBox()
        const button = await create.boundingBox()
        const x = box.x + box.width / 2, y = box.y + box.height / 2
        await page.mouse.move(x, y)
        await expect(reminder).toHaveCount(0)
        overview.resolve()
        await expect(reminder).toContainText(name)
        await expect(reminder).toBeInViewport({ ratio: 1 })
        await expect(row).toBeFocused()
        expect(await row.boundingBox()).toEqual(box)
        expect(await create.boundingBox()).toEqual(button)
        await page.mouse.click(x, y)
        await expect(page).toHaveURL(new RegExp('/docs/' + id + '[?]'))
        await expect(saved(page)).toHaveText('所有修改已保存')
        await page.goBack()
        await expect(row).toBeFocused()
      } finally {
        overview.resolve()
      }
    })
    await page.route(path, failInbox, { times: 1 })
    await expect(reminder).toContainText(name)
    await reminder.getByRole('link', { name: '查看并处理邀请' }).press('Enter')
    await expect(page).toHaveURL(/\/groups#group-invitations$/)
    await expect(retry).toBeEnabled()
    const held = Promise.withResolvers()
    let reads = 0
    await page.route(path, async route => {
      reads++
      await held.promise
      await failInbox(route)
    })
    try {
      await retry.press('Enter')
      await expect(refresh).toBeFocused()
      await expect(refresh).toBeInViewport({ ratio: 1 })
      await expect(refresh).toHaveAttribute('aria-busy', 'true')
      await expect(inbox.getByText('正在加载…')).toBeVisible()
      await page.keyboard.press('Enter')
      await expect.poll(() => reads).toBe(1)
      await page.screenshot({ path: testInfo.outputPath(`invite-retry-loading-${width}.png`) })
      held.resolve()
      await expect(error).toContainText('收到的邀请未能加载')
      await expect(refresh).toBeFocused()
      await expect(refresh).toHaveAttribute('aria-busy', 'false')
      expect(reads).toBe(1)
      await page.screenshot({ path: testInfo.outputPath(`invite-retry-failure-${width}.png`) })
    } finally {
      held.resolve()
      await page.unroute(path)
    }

    await page.keyboard.press('Enter')
    await expect(inbox.getByText(name, { exact: true })).toBeVisible()
    await expect(refresh).toBeFocused()
    await page.keyboard.press('Tab')
    const accept = inbox.getByRole('button', { name: '接受邀请' })
    await expect(accept).toBeFocused()
    await expect(accept).toBeInViewport({ ratio: 1 })
    await page.screenshot({ path: testInfo.outputPath(`invite-next-action-${width}.png`) })
    await page.keyboard.press('Enter')
    const joinedGroup = page.getByRole('region', { name, exact: true })
    await expect(joinedGroup.getByRole('heading', { name, exact: true, level: 3 })).toBeVisible()
    await expect(joinedGroup).toContainText('我的角色：成员')
    await expect(inbox.getByText('暂无待处理邀请')).toBeVisible()

    await page.goto('/home')
    await expect(page.getByRole('button', { name: '刷新概览' })).toBeEnabled()
    await expect(reminder).toHaveCount(0)
    await page.route(path, failInbox, { times: 1 })
    await page.goto('/groups#group-invitations')
    await retry.press('Enter')
    await expect(inbox.getByText('暂无待处理邀请')).toBeVisible()
    await expect(refresh).toBeFocused()
    await expect(refresh).toBeInViewport({ ratio: 1 })
  }
})

test('declining one group invitation reports progress and keeps the next invitation reachable', async ({ page, browser, request }, testInfo) => {
  const invited = await createAccount(request)
  const owner = await createAccount(request)
  const ownerPage = await browser.newPage({ baseURL: process.env.COPAGE_E2E_FRONTEND_ORIGIN })
  let token
  try {
    await login(ownerPage, owner)
    token = await ownerPage.evaluate(() => localStorage.getItem('collab-token'))
  } finally {
    await ownerPage.close()
  }
  const authorization = { Authorization: `Bearer ${token}` }
  const sendInvitation = async name => {
    const response = await request.post(`${backend}/api/groups`, {
      headers: { ...authorization, 'Idempotency-Key': randomUUID() }, data: { name, description: '隔离邀请验收' },
    })
    const group = await response.json()
    expect(group.code).toBe(0)
    const sent = await request.post(`${backend}/api/groups/${group.data.id}/invitations`, {
      headers: authorization, data: { username: invited.username },
    })
    expect((await sent.json()).code).toBe(0)
    return group.data.id
  }

  const inbox = page.getByRole('region', { name: '收到的邀请' })
  const heading = inbox.getByRole('heading', { name: '收到的邀请' })
  const rowFor = name => inbox.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
  const confirmed = inbox.getByRole('status').filter({ hasText: '已拒绝邀请' })
  await login(page, invited)
  await page.emulateMedia({ reducedMotion: 'reduce' })

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    const target = '校刊邀约 ' + width
    const other = '采访约稿 ' + width
    const targetId = await sendInvitation(target)
    await sendInvitation(other)
    const endpoint = url => url.pathname === `/api/groups/${targetId}/invitation`
    const targetRow = rowFor(target)
    const otherRow = rowFor(other)
    const decline = targetRow.getByRole('button', { name: /^拒\s*绝$/ })
    await page.goto('/home')
    await page.goto('/groups#group-invitations')
    await expect(otherRow).toBeVisible()

    await page.route(endpoint, route => route.fulfill({ status: 503, json: { code: 503, message: '暂未收到拒绝结果' } }), { times: 1 })
    await decline.press('Enter')
    const review = page.getByRole('button', { name: '核对操作结果' })
    await expect(review).toBeVisible()
    await expect(heading).toBeFocused()
    await expect(confirmed).toHaveCount(0)
    await expect(targetRow).toBeVisible()
    await expect(otherRow).toBeVisible()
    await review.press('Enter')
    await expect(page.getByText('已重新读取相关资料，请核对上次操作的实际结果。')).toBeVisible()
    await expect(decline).toBeEnabled()

    const held = Promise.withResolvers()
    let declines = 0
    await page.route(endpoint, async route => {
      declines++
      await held.promise
      await route.continue()
    })
    try {
      await decline.press('Enter')
      const pending = targetRow.getByRole('status').filter({ hasText: '正在拒绝邀请' })
      await expect(pending).toBeInViewport({ ratio: 1 })
      await expect(decline).toBeFocused()
      await expect(decline).toBeInViewport({ ratio: 1 })
      await expect(decline).toHaveAttribute('aria-busy', 'true')
      await expect(otherRow.getByRole('status')).toHaveCount(0)
      await page.keyboard.press('Enter')
      await expect.poll(() => declines).toBe(1)
      await page.screenshot({ path: testInfo.outputPath(`decline-pending-${width}.png`) })
      const reply = page.waitForResponse(response => endpoint(new URL(response.url())) && response.request().method() === 'POST')
      held.resolve()
      expect((await (await reply).json()).code).toBe(0)
      await expect(confirmed).toBeInViewport({ ratio: 1 })
      await expect(targetRow).toHaveCount(0)
      await expect(otherRow).toBeVisible()
      await expect(heading).toBeFocused()
      expect(declines).toBe(1)
    } finally {
      held.resolve()
      await page.unroute(endpoint)
    }
    await page.keyboard.press('Tab')
    await expect(inbox.getByRole('button', { name: '刷新邀请' })).toBeFocused()
    await page.keyboard.press('Tab')
    const acceptOther = otherRow.getByRole('button', { name: '接受邀请' })
    await expect(acceptOther).toBeFocused()
    await page.screenshot({ path: testInfo.outputPath(`decline-confirmed-${width}.png`) })
    await page.keyboard.press('Enter')
    await expect(page.getByRole('region', { name: other, exact: true })).toContainText('我的角色：成员')
    await expect(inbox.getByText('暂无待处理邀请')).toBeVisible()
  }
})

test('accepting a group invitation shows progress and respects later keyboard navigation', async ({ page, browser, request }, testInfo) => {
  const invited = await createAccount(request)
  const owner = await createAccount(request)
  const ownerPage = await browser.newPage({ baseURL: process.env.COPAGE_E2E_FRONTEND_ORIGIN })
  let token
  try {
    await login(ownerPage, owner)
    token = await ownerPage.evaluate(() => localStorage.getItem('collab-token'))
  } finally {
    await ownerPage.close()
  }
  const authorization = { Authorization: `Bearer ${token}` }
  const sendInvitation = async name => {
    const response = await request.post(`${backend}/api/groups`, {
      headers: { ...authorization, 'Idempotency-Key': randomUUID() }, data: { name, description: '整理这期采访和版面' },
    })
    const group = await response.json()
    expect(group.code).toBe(0)
    const sent = await request.post(`${backend}/api/groups/${group.data.id}/invitations`, {
      headers: authorization, data: { username: invited.username },
    })
    expect((await sent.json()).code).toBe(0)
    return url => url.pathname === `/api/groups/${group.data.id}/invitation`
  }
  const inbox = page.getByRole('region', { name: '收到的邀请' })
  const heading = inbox.getByRole('heading', { name: '收到的邀请' })
  const rowFor = name => inbox.getByRole('listitem').filter({ has: page.getByText(name, { exact: true }) })
  const review = inbox.getByRole('button', { name: '核对操作结果' })
  const refresh = inbox.getByRole('button', { name: '刷新邀请' })
  const openGroup = inbox.getByRole('button', { name: '查看成员' })
  await login(page, invited)
  await page.emulateMedia({ reducedMotion: 'reduce' })

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    const immediateName = '校刊编务 ' + width
    const deferredName = '采访统筹 ' + width
    const immediateEndpoint = await sendInvitation(immediateName)
    const deferredEndpoint = await sendInvitation(deferredName)
    const firstRow = rowFor(immediateName)
    const secondRow = rowFor(deferredName)
    const firstAccept = firstRow.getByRole('button', { name: '接受邀请' })
    const secondAccept = secondRow.getByRole('button', { name: '接受邀请' })
    await page.goto('/groups#group-invitations')
    await expect(secondRow).toBeVisible()
    await expect(firstAccept).toBeEnabled()

    await page.route(immediateEndpoint, route => route.fulfill({ status: 503, json: { code: 503, message: '暂未收到接受结果' } }), { times: 1 })
    await firstAccept.press('Enter')
    await expect(heading).toBeFocused()
    await expect(inbox.getByRole('alert')).toContainText('操作结果未确认')
    await expect(inbox.getByText('已加入小组', { exact: true })).toHaveCount(0)
    await page.keyboard.press('Tab')
    await expect(refresh).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(review).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(firstAccept).toBeEnabled()
    await expect(secondAccept).toBeEnabled()
    await expect(refresh).toBeFocused()

    const held = Promise.withResolvers()
    let acceptances = 0
    await page.route(immediateEndpoint, async route => {
      acceptances++
      expect(route.request().postDataJSON().accept).toBe(true)
      await held.promise
      await route.continue()
    })
    const immediateDetail = page.getByRole('region', { name: immediateName, exact: true })
    try {
      await firstAccept.press('Enter')
      const pending = firstRow.getByRole('status').filter({ hasText: '正在接受邀请' })
      await expect(pending).toBeInViewport({ ratio: 1 })
      await expect(firstAccept).toBeFocused()
      await expect(firstAccept).toBeInViewport({ ratio: 1 })
      await expect(firstAccept).toHaveAttribute('aria-busy', 'true')
      await expect(secondRow.getByRole('status')).toHaveCount(0)
      await page.keyboard.press('Enter')
      await expect.poll(() => acceptances).toBe(1)
      await page.screenshot({ path: testInfo.outputPath(`accept-pending-${width}.png`) })
      const reply = page.waitForResponse(response => immediateEndpoint(new URL(response.url())) && response.request().method() === 'POST')
      held.resolve()
      expect((await (await reply).json()).code).toBe(0)
      await expect(immediateDetail).toContainText('我的角色：成员')
      await expect(immediateDetail.getByRole('heading', { name: immediateName })).toBeFocused()
      await expect(firstRow).toHaveCount(0)
      await expect(secondAccept).toBeEnabled()
      expect(acceptances).toBe(1)
    } finally {
      held.resolve()
      await page.unroute(immediateEndpoint)
    }

    const deferredHeld = Promise.withResolvers()
    await page.route(deferredEndpoint, async route => {
      await deferredHeld.promise
      await route.continue()
    })
    const deferredDetail = page.getByRole('region', { name: deferredName, exact: true })
    try {
      await inbox.scrollIntoViewIfNeeded()
      await secondAccept.press('Enter')
      await expect(secondAccept).toHaveAttribute('aria-busy', 'true')
      await page.keyboard.press('Shift+Tab')
      const currentFocus = await page.evaluateHandle(() => document.activeElement)
      expect(await currentFocus.evaluate(element => element.matches('header a, header button'))).toBe(true)
      const reply = page.waitForResponse(response => deferredEndpoint(new URL(response.url())) && response.request().method() === 'POST')
      deferredHeld.resolve()
      expect((await (await reply).json()).code).toBe(0)
      await expect(inbox.getByRole('status')).toHaveText('已加入「' + deferredName + '」')
      await expect(inbox.getByText('暂无待处理邀请')).toBeVisible()
      await expect(immediateDetail).toBeVisible()
      await expect(deferredDetail).toHaveCount(0)
      expect(await currentFocus.evaluate(element => element === document.activeElement)).toBe(true)
      await currentFocus.dispose()
    } finally {
      deferredHeld.resolve()
      await page.unroute(deferredEndpoint)
    }
    await openGroup.scrollIntoViewIfNeeded()
    await expect(openGroup).toBeInViewport({ ratio: 1 })
    await page.screenshot({ path: testInfo.outputPath(`accept-confirmed-${width}.png`) })
    await openGroup.press('Enter')
    await expect(deferredDetail).toContainText('我的角色：成员')
    await expect(deferredDetail.getByRole('heading', { name: deferredName })).toBeFocused()
  }
})

test('an old member button cannot overwrite a submitted group filter during navigation', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  for (const name of ['校刊编辑部', '阅读节策划组']) {
    const result = await request.post(backend + '/api/groups', {
      headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() }, data: { name },
    })
    expect((await result.json()).code).toBe(0)
  }
  const filter = page.getByRole('textbox', { name: '筛选小组名称或简介' })
  const member = page.getByRole('button', { name: '查看成员「校刊编辑部」' })
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 850 })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    await page.goto('/groups')
    await expect(member).toBeEnabled()
    await filter.fill('校刊')
    const hold = Promise.withResolvers()
    const filtered = url => url.pathname === '/api/groups' && url.searchParams.get('keyword') === '校刊'
    await page.route(filtered, async route => {
      await hold.promise
      await route.fulfill({ status: 503, json: { code: 503, message: '小组暂不可用' } })
    }, { times: 1 })
    try {
      // 在同一次按键冒泡中触发旧行，稳定覆盖地址已变而新结果尚未渲染的间隙。
      await member.evaluate(button => {
        document.addEventListener('keydown', () => button.click(), { once: true })
      })
      await filter.press('Enter')
      await expect(page).toHaveURL(url => url.searchParams.get('keyword') === '校刊' && !url.searchParams.has('group'))
      await expect(member).toHaveCount(0)
      await expect(page.getByText('小组合计：2')).toHaveCount(0)
      await expect(filter).toBeFocused()
    } finally { hold.resolve() }
    await page.getByRole('button', { name: '重试小组列表' }).press('Enter')
    await expect(page.getByText('匹配的小组：1')).toBeVisible()
    await member.press('Enter')
    await expect(page).toHaveURL(url => url.searchParams.get('keyword') === '校刊' && url.searchParams.has('group'))
    await page.reload()
    await expect(filter).toHaveValue('校刊')
    await expect(page.locator('#group-detail-title')).toHaveText('校刊编辑部')
    await filter.fill('没有此组')
    await filter.press('Enter')
    await expect(page.getByText('没有匹配的小组，请调整关键词或清除筛选')).toBeVisible()
    await page.getByRole('button', { name: '清除小组筛选' }).press('Enter')
    await expect(page.getByText('小组合计：2')).toBeVisible()
  }
})

test('group projects return to the filtered member list after editing and verify direct entry', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const post = async (path, data) => {
    const response = await request.post(backend + '/api/' + path, {
      headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() }, data,
    })
    const result = await response.json()
    expect(result.code).toBe(0)
    return result.data
  }
  const group = await post('groups', { name: '校刊编辑部' })
  const empty = await post('groups', { name: '阅读节策划组' })
  const project = await post('projects', { name: '十二月号', groupId: group.id })
  const title = '封面访谈｜社区书店'
  const doc = await post('doc', { title })
  await post('projects/' + project.id + '/documents', { docId: doc.id })
  const filter = page.getByRole('textbox', { name: '筛选小组名称或简介' })
  const members = page.getByRole('link', { name: '查看小组成员' })
  const all = page.getByRole('button', { name: '查看全部项目' })
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 850 })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    await page.goto('/groups')
    await filter.fill('校刊')
    await filter.press('Enter')
    await expect(page.getByText('匹配的小组：1')).toBeVisible()
    await expect(page.getByRole('button', { name: '查看成员「阅读节策划组」' })).toHaveCount(0)
    await page.getByRole('button', { name: '查看成员「校刊编辑部」' }).press('Enter')
    await expect(page).toHaveURL(url => url.searchParams.get('keyword') === '校刊' && url.searchParams.get('group') === String(group.id))
    const source = page.url()
    await page.getByRole('link', { name: '查看小组项目' }).press('Enter')
    await expect(members).toBeVisible()
    const box = await members.boundingBox()
    expect(box.x + box.width).toBeLessThanOrEqual(width)
    expect(Math.abs(box.y - (await all.boundingBox()).y)).toBeLessThan(5)
    await page.getByRole('button', { name: '查看项目「十二月号」' }).press('Enter')
    await page.getByRole('link', { name: title, exact: true }).press('Enter')
    await expect(page.locator('.editor-save-status')).toHaveText('所有修改已保存')
    expect(decodeURIComponent(page.url())).not.toContain('校刊')
    await page.getByRole('button', { name: '返回项目' }).press('Enter')
    await members.press('Enter')
    await expect(page).toHaveURL(source)
    await expect(page.locator('#group-detail-title')).toBeFocused()
    await expect(page.locator('#group-detail-title')).toHaveText('校刊编辑部')
    await expect(filter).toHaveValue('校刊')

    let release
    const held = new Promise(resolve => { release = resolve })
    await page.route('**/api/groups/' + empty.id, async route => {
      await held
      await route.fulfill({ status: 503, json: { code: 503, message: '小组读取失败' } })
    }, { times: 1 })
    try {
      await page.goto('/projects?scope=group&groupId=' + empty.id)
      await expect(page.getByText(/正在读取小组资料/)).toBeVisible()
      await expect(members).toHaveCount(0)
    } finally { release() }
    const retry = page.getByRole('button', { name: '重试小组资料' })
    await expect(retry).toBeVisible()
    await expect(members).toHaveCount(0)
    await retry.press('Enter')
    await expect(members).toHaveAttribute('href', '/groups?group=' + empty.id)
    await all.press('Enter')
    await expect(page).toHaveURL(/\/projects$/)
    await expect(members).toHaveCount(0)
  }
})

test('project reads keep the keyboard in the relevant section at desktop and narrow widths', async ({ page, request }, testInfo) => {
  await login(page, await createAccount(request))
  const name = '校园写作项目'
  const projectId = await createProject(page, request, name, '供编辑部整理校园文章与采访记录。')
  const listPath = '/api/projects'
  const detailPath = `${listPath}/${projectId}`
  const open = page.getByRole('button', { name: '查看项目' })
  const detail = page.getByRole('region', { name })
  const heading = detail.getByRole('heading', { name, exact: true })
  const detailRoute = `**${detailPath}?*`
  const fail = { status: 503, json: { code: 503, message: '暂时无法读取' } }
  await page.emulateMedia({ reducedMotion: 'reduce' })

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.goto('/projects')
    await expect(open).toBeEnabled()
    const firstHeading = page.getByRole('heading', { name: '项目资料', exact: true })
    const retry = page.getByRole('button', { name: '重试项目资料' })
    let releaseFailure
    const delayedFailure = new Promise(resolve => { releaseFailure = resolve })
    let firstReads = 0
    await page.route(detailRoute, async route => {
      firstReads += 1
      if (firstReads === 2) await delayedFailure
      if (firstReads <= 2) await route.fulfill(fail)
      else await route.continue()
    })
    try {
      await open.press('Enter')
      await expect(retry).toBeVisible()
      await expect(firstHeading).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(retry).toBeFocused()
      if (width === 320) {
        await page.keyboard.press('Tab')
        await expect(page.getByRole('button', { name: '返回项目列表', exact: true })).toBeFocused()
        await page.keyboard.press('Shift+Tab')
        await expect(retry).toBeFocused()
      }
      await page.keyboard.press('Enter')
      await expect(page.getByRole('status').filter({ hasText: '正在读取项目资料…' })).toBeVisible()
      await expect(firstHeading).toBeFocused()
      await expect(firstHeading).toBeInViewport({ ratio: 1 })
      await expect(firstHeading).toHaveCSS('outline-style', 'solid')
      await expect(firstHeading.locator('..')).toHaveCSS('overflow', 'visible')
      await page.screenshot({ path: testInfo.outputPath(`project-retry-after-${width}.png`) })
      releaseFailure()
      await expect(retry).toBeVisible()
      await expect(firstHeading).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(retry).toBeFocused()
      const recovered = page.waitForResponse(response => new URL(response.url()).pathname === detailPath)
      await page.keyboard.press('Enter')
      expect((await recovered).ok()).toBe(true)
      await expect(heading).toBeFocused()
      await expect(heading).toBeInViewport({ ratio: 1 })
      await expect(detail.getByText('还没有你可访问的文档，可以新建一篇或加入已有文档')).toBeVisible()
      await page.keyboard.press('Tab')
      await expect(detail.getByRole('button', { name: '刷新项目资料' })).toBeFocused()
      expect(firstReads).toBe(3)
    } finally {
      releaseFailure()
      await page.unroute(detailRoute)
    }

    await page.goto('/projects')
    await expect(open).toBeEnabled()
    await page.route(detailRoute, route => route.fulfill(fail), { times: 1 })
    await open.press('Enter')
    await expect(retry).toBeVisible()
    await expect(firstHeading).toBeFocused()
    let releaseRecovery
    const delayedRecovery = new Promise(resolve => { releaseRecovery = resolve })
    await page.route(detailRoute, async route => {
      await delayedRecovery
      await route.continue()
    }, { times: 1 })
    try {
      await retry.press('Enter')
      await expect(page.getByRole('status').filter({ hasText: '正在读取项目资料…' })).toBeVisible()
      const projectFilter = page.getByRole('textbox', { name: '筛选项目名称' })
      await projectFilter.fill('校园')
      releaseRecovery()
      await expect(heading).toBeVisible()
      await expect(projectFilter).toBeFocused()
      await expect(projectFilter).toHaveValue('校园')
    } finally {
      releaseRecovery()
    }

    await page.goto('/projects')
    await expect(open).toBeEnabled()
    const reads = []
    const record = request => {
      const url = new URL(request.url())
      if (request.method() === 'GET' && [listPath, detailPath].includes(url.pathname)) reads.push(url)
    }
    page.on('request', record)
    let release
    const delayed = new Promise(resolve => { release = resolve })
    await page.route(detailRoute, async route => {
      await delayed
      await route.continue()
    }, { times: 1 })

    try {
      await open.press('Enter')
      await expect(open).toBeEnabled()
      await expect(open).toHaveAttribute('aria-expanded', 'true')
      await expect(page.getByRole('region', { name: '项目资料' }).getByRole('heading')).not.toBeFocused()
    } finally {
      release()
    }
    await expect(heading).toBeFocused()
    await expect(heading).toBeInViewport()
    await expect(detail.getByText('还没有你可访问的文档，可以新建一篇或加入已有文档')).toBeVisible()

    const filter = detail.getByRole('textbox', { name: '筛选项目内文档' })
    await filter.fill('待查文档')
    await filter.press('Enter')
    await expect(detail.getByText('没有符合条件且可访问的文档')).toBeVisible()
    await expect(open).toBeEnabled()
    await page.route(detailRoute, route => route.fulfill(fail), { times: 1 })
    await detail.getByRole('button', { name: '刷新项目资料' }).press('Enter')
    const failed = detail.getByRole('region', { name: '项目文档' })
    await expect(failed.getByRole('alert')).toBeVisible()
    await expect(filter).toHaveValue('待查文档')
    await expect(open).toBeEnabled()
    await failed.getByRole('button', { name: '重试项目资料' }).press('Enter')
    await expect(detail.getByText('没有符合条件且可访问的文档')).toBeVisible()
    await expect(filter).toBeFocused()
    expect(reads.map(url => url.pathname)).toEqual([detailPath, detailPath, detailPath, detailPath])
    expect(reads[1].searchParams.get('keyword')).toBe('待查文档')
    reads.length = 0

    await page.goto(`/projects?project=${projectId}&page=8&docPage=8`)
    await expect(page).toHaveURL(url => url.searchParams.get('project') === String(projectId) &&
      url.searchParams.get('page') === '1' && url.searchParams.get('docPage') === '1')
    await expect(open).toBeEnabled()
    await expect(heading).toBeVisible()
    for (const path of [listPath, detailPath]) {
      expect(reads.filter(url => url.pathname === path).map(url => url.searchParams.get('page'))).toEqual(['8', '1'])
    }
    reads.length = 0

    await page.route('**/api/projects?*', route => route.fulfill(fail), { times: 1 })
    await page.reload()
    const retryList = page.getByRole('button', { name: '重试项目列表' })
    await expect(retryList).toBeEnabled()
    await expect(heading).toBeVisible()
    await retryList.press('Enter')
    await expect(open).toBeEnabled()
    await expect(heading).toBeVisible()
    expect(reads.filter(url => url.pathname === listPath)).toHaveLength(2)
    expect(reads.filter(url => url.pathname === detailPath)).toHaveLength(1)
    page.off('request', record)
  }
})

test('project document titles submit on Enter and confirm the same creation after a lost response', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const dialog = page.getByRole('dialog', { name: '新建文档并加入项目' })
  const field = dialog.getByRole('textbox', { name: '新文档标题' })
  const confirm = dialog.getByRole('button', { name: '确认原创建' })
  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    const project = await createProject(page, request, '校刊 ' + width)
    const endpoint = '**/api/projects/' + project + '/documents/new'
    const release = Promise.withResolvers()
    const attempts = []
    let originalId
    await page.route(endpoint, async route => {
      const req = route.request()
      attempts.push({ key: req.headers()['idempotency-key'], data: req.postDataJSON() })
      if (attempts.length > 1) return route.continue()
      const created = await route.fetch()
      originalId = (await created.json()).data.id
      await release.promise
      await route.fulfill({ status: 503, json: { code: 503, message: '回复未送达' } })
    })
    const name = '本周选题会 ' + width
    try {
      await page.goto('/projects?project=' + project)
      await page.getByRole('button', { name: '新建文档', exact: true }).press('Enter')
      await expect(field).toBeFocused()
      await page.keyboard.insertText('   ')
      await expect(dialog.getByRole('button', { name: '新建并开始编辑' })).toBeDisabled()
      await field.press('Enter')
      if (width === 320) {
        await dialog.getByRole('combobox', { name: '起始内容' }).press('ArrowDown')
        await page.locator('.ant-select-dropdown').getByText('会议纪要', { exact: true }).click()
      }
      await field.fill(name)
      await field.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
      expect(attempts).toHaveLength(0)
      await field.press('Enter')
      await expect(dialog.getByRole('button', { name: '正在提交…' })).toHaveAttribute('aria-busy', 'true')
      await expect(field).toBeFocused()
      await expect(field).toHaveAttribute('readonly', '')
      await page.keyboard.press('Enter')
      await expect.poll(() => originalId).toBeGreaterThan(0)
      expect(attempts).toHaveLength(1)
    } finally { release.resolve() }
    await expect(dialog.getByRole('alert')).toContainText('结果未确认')
    await expect(field).toHaveValue(name)
    await expect(field).toBeDisabled()
    await expect(confirm).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')
    expect(new URL(page.url()).pathname).toBe('/docs/' + originalId)
    await expect(page.locator('.editor-title')).toHaveText(name)
    if (width === 320) await expect(editor(page)).toContainText('议题与讨论')
    else await expect(editor(page)).toHaveText('')
    expect(attempts[0].key).toBeTruthy()
    expect(attempts).toEqual([attempts[0], attempts[0]])
    await page.getByRole('button', { name: '返回项目' }).press('Enter')
    await expect(page.getByRole('link', { name, exact: true })).toHaveCount(1)
  }
})

test('keyboard creation in a filtered project starts writing and keeps the new document reachable', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const create = page.getByRole('button', { name: '新建文档', exact: true })
  const field = page.getByRole('textbox', { name: '新文档标题' })
  const filter = page.getByRole('textbox', { name: '筛选项目内文档' })
  const back = page.getByRole('button', { name: '返回项目', exact: true })
  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    const project = await createProject(page, request, '校刊编辑部 ' + width)
    const source = '/projects?' + new URLSearchParams({ project: String(project), docKeyword: '访谈' })
    await page.goto(source)
    await create.press('Enter')
    await expect(field).toBeFocused()
    await field.fill('校刊目录')
    await field.press('Enter')
    await expect(editor(page)).toBeFocused()
    await page.keyboard.insertText('春季试刊')
    await expect(saved(page)).toHaveText('所有修改已保存')
    const path = new URL(page.url()).pathname
    const link = page.getByRole('link', { name: '打开刚建的文档 #' + path.split('/').pop() })
    await back.press('Enter')
    await expect(filter).toHaveValue('访谈')
    await expect(page.getByText(/匹配 0 篇/)).toBeVisible()
    await expect(link).toBeFocused()
    await expect(link).toBeInViewport({ ratio: 1 })
    await link.press('Enter')
    await expect(editor(page)).toHaveText('春季试刊')
    await expect(editor(page)).not.toBeFocused()
    expect(new URL(page.url()).pathname).toBe(path)
    const detail = url => url.pathname === '/api/projects/' + project
    const held = Promise.withResolvers()
    await page.route(detail, async route => {
      await held.promise
      await route.fulfill({ status: 503, json: { code: 503, message: '读取项目失败' } })
    }, { times: 1 })
    try {
      await page.goBack()
      await expect(page.locator('#project-detail-title')).toBeVisible()
      await expect(link).toHaveCount(0)
    } finally { held.resolve() }
    const retry = page.getByRole('button', { name: '重试项目资料' })
    await expect(retry).toBeVisible()
    await expect(link).toHaveCount(0)
    await retry.press('Enter')
    await expect(link).toBeVisible()
    await filter.fill('目录')
    await filter.press('Enter')
    await expect(page.getByRole('link', { name: '校刊目录', exact: true })).toBeVisible()
    await expect(link).toHaveCount(0)
    await create.press('Enter')
    await expect(field).toBeFocused()
    await field.fill('校刊目录')
    await field.press('Enter')
    await expect(editor(page)).toBeFocused()
    const secondPath = new URL(page.url()).pathname
    expect(secondPath).not.toBe(path)
    await page.goBack()
    await expect(page.getByRole('link', { name: '校刊目录', exact: true })).toHaveCount(2)
    await expect(page.locator('a[href^="' + secondPath + '?"]')).toBeFocused()
    await expect(page.getByRole('link', { name: /打开刚建的文档/ })).toHaveCount(0)
  }
})

test('project document preview waits for a template choice and preserves the draft through a load failure', async ({ page, request }, testInfo) => {
  await login(page, await createAccount(request))
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const previewAsset = url => /^\/assets\/DocumentPreview-[^/]+\.js$/.test(url.pathname)
  let previewRequests = 0
  page.on('request', request => { if (previewAsset(new URL(request.url()))) previewRequests++ })
  const newDocument = page.getByRole('button', { name: '新建文档', exact: true })
  const dialog = page.getByRole('dialog', { name: '新建文档并加入项目' })
  const field = dialog.getByRole('textbox', { name: '新文档标题' })
  const selection = dialog.locator('.ant-select-selection-item')
  const chooseMeetingTemplate = async () => {
    await dialog.getByRole('combobox', { name: '起始内容' }).press('ArrowDown')
    await page.locator('.ant-select-dropdown').getByText('会议纪要', { exact: true }).click()
    await expect(selection).toHaveText('会议纪要')
  }

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    const project = await createProject(page, request, '项目模板验收 ' + width)
    const projectUrl = '/projects?project=' + project
    const initialRequests = previewRequests
    const draftTitle = '选题编辑会 ' + width
    await page.goto(projectUrl)
    await expect(newDocument).toBeEnabled()
    expect(previewRequests).toBe(initialRequests)
    await newDocument.press('Enter')
    await expect(field).toHaveValue('未命名文档')
    await expect(selection).toHaveText('空白文档')
    expect(previewRequests).toBe(initialRequests)
    await field.fill(draftTitle)

    const held = Promise.withResolvers()
    const keepPreviewUnavailable = async route => {
      await held.promise
      await route.fulfill({ status: 503 })
    }
    await page.route(previewAsset, keepPreviewUnavailable)
    try {
      await chooseMeetingTemplate()
      await expect.poll(() => previewRequests).toBeGreaterThan(initialRequests)
      const loading = dialog.getByRole('status').filter({ hasText: '正在加载模板预览' })
      await expect(loading).toBeInViewport({ ratio: 1 })
      await expect(field).toHaveValue(draftTitle)
      await page.screenshot({ path: testInfo.outputPath(`project-preview-loading-${width}.png`) })
      held.resolve()

      const error = dialog.getByRole('alert').filter({ hasText: '模板预览加载失败' })
      await expect(error).toBeInViewport({ ratio: 1 })
      await expect(field).toHaveValue(draftTitle)
      await expect(selection).toHaveText('会议纪要')
      await page.screenshot({ path: testInfo.outputPath(`project-preview-failure-${width}.png`) })
      await dialog.getByRole('button', { name: /^取\s*消$/ }).press('Enter')
      await expect(dialog).toBeHidden()
    } finally {
      held.resolve()
      await page.unroute(previewAsset, keepPreviewUnavailable)
    }

    await page.reload()
    await newDocument.press('Enter')
    await field.fill(draftTitle)
    await chooseMeetingTemplate()
    await expect(dialog.locator('.document-preview .ql-editor')).toContainText('议题与讨论')
    await expect(field).toHaveValue(draftTitle)
    await dialog.getByRole('button', { name: '新建并开始编辑' }).press('Enter')
    await expect(page).toHaveURL(/\/docs\/\d+/)
    await expect(page.getByRole('banner').getByRole('heading', { level: 1 })).toHaveText(draftTitle)
    await expect(editor(page)).toContainText('议题与讨论')
    await page.getByRole('button', { name: '返回项目', exact: true }).press('Enter')
    await expect(page).toHaveURL(url => url.searchParams.get('project') === String(project))
    await expect(page.getByRole('link', { name: draftTitle })).toBeVisible()
  }
})

test('a pending project document filter keeps focus and discards results from older queries', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const name = '校园写作项目'
  const projectId = await createProject(page, request, name)
  const otherName = '校对计划'
  await createProject(page, request, otherName)
  const docId = await createDocument(page)
  const documentName = '阅读节素材'
  await rename(page, documentName)
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const link = await request.post(`${backend}/api/projects/${projectId}/documents`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { docId },
  })
  expect(link.status()).toBe(200)
  expect((await link.json()).code).toBe(0)

  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 760 })
    await page.goto(`/projects?project=${projectId}`)
    const projects = page.getByRole('region', { name: '项目列表', exact: true })
    const detail = page.getByRole('region', { name })
    const filter = detail.getByRole('textbox', { name: '筛选项目内文档' })
    const doc = detail.getByRole('link', { name: documentName, exact: true })
    const openProject = projectName => projects.getByRole('button', { name: `查看项目「${projectName}」`, exact: true })
    const returnToList = detail.getByRole('button', { name: '返回项目列表', exact: true })
    await expect(doc).toBeVisible()
    await expect(openProject(name)).toHaveAttribute('aria-expanded', 'true')
    await expect(openProject(name)).toHaveAccessibleDescription('个人项目 · 1 篇可访问文档')
    await expect(openProject(name).locator('.workspace-directory-copy')).toHaveCSS('display', 'grid')
    await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
    await filter.fill('未提交的查询')
    if (width === 320) {
      const selectedUrl = page.url()
      await returnToList.press('Enter')
      const projectsTitle = projects.getByRole('heading', { name: '项目列表', exact: true })
      await expect(projectsTitle).toBeFocused()
      await expect(projectsTitle).toBeInViewport({ ratio: 1 })
      await expect(filter).toHaveValue('未提交的查询')
      await expect(page).toHaveURL(selectedUrl)
    } else {
      const navigationBounds = await projects.boundingBox()
      const detailBounds = await detail.boundingBox()
      expect(navigationBounds.x + navigationBounds.width).toBeLessThan(detailBounds.x)
      await expect(returnToList).toBeHidden()
    }
    await openProject(otherName).press('Enter')
    const otherDetail = page.getByRole('region', { name: otherName })
    await expect(otherDetail.getByRole('textbox', { name: '筛选项目内文档' })).toHaveValue('')
    await expect(openProject(otherName)).toHaveAttribute('aria-expanded', 'true')
    await expect(openProject(name)).toHaveAttribute('aria-expanded', 'false')
    await expect(doc).toHaveCount(0)
    await openProject(name).press('Enter')
    await expect(doc).toBeVisible()

    const slowQuery = '无匹配结果'
    const slowRoute = url => url.pathname === `/api/projects/${projectId}` && url.searchParams.get('keyword') === slowQuery
    let release
    const delayed = new Promise(resolve => { release = resolve })
    const slowRequest = page.waitForRequest(req => slowRoute(new URL(req.url())))
    await page.route(slowRoute, async route => {
      await delayed
      await route.continue()
    }, { times: 1 })
    try {
      await filter.fill(slowQuery)
      await filter.press('Enter')
      await slowRequest
      await expect(detail.getByRole('status')).toHaveText('正在读取项目文档…')
      await expect(filter).toBeFocused()
      await expect(filter).toBeInViewport()
      await expect(doc).toHaveCount(0)
      await expect(detail.getByRole('button', { name: '新建文档' })).toBeDisabled()

      await filter.fill('阅读节')
      await filter.press('Enter')
      await expect(doc).toBeVisible()
      await expect(filter).toBeFocused()
    } finally {
      release()
    }
    const denied = page.waitForResponse(response => new URL(response.url()).pathname === `/api/projects/${projectId}` &&
      response.status() === 403)
    await page.route(`**/api/projects/${projectId}?*`, route => route.fulfill({
      status: 403,
      json: { code: 403, message: '当前账号无权访问该项目' },
    }), { times: 1 })
    await filter.fill('换个查询')
    await filter.press('Enter')
    await denied
    const unavailable = page.getByRole('region', { name: '项目资料' })
    await expect(unavailable.getByRole('alert')).toBeVisible()
    await expect(filter).toHaveCount(0)
    await expect(doc).toHaveCount(0)
    await expect(unavailable.getByRole('button', { name: '重试项目资料' })).toBeEnabled()
  }
})

test('the project document picker starts in the filter and returns to its trigger', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const docId = await createDocument(page)
  const docTitle = '场地交接记录'
  await rename(page, docTitle)
  const projectId = await createProject(page, request, '校刊资料')

  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 850 })
    await page.goto(`/projects?project=${projectId}`)
    const trigger = page.getByRole('button', { name: '加入已有文档', exact: true })
    await trigger.press('Enter')
    const picker = page.getByRole('dialog', { name: '加入已有文档' })
    const filter = picker.getByRole('textbox', { name: '筛选可加入的文档' })
    await expect(filter).toBeFocused()
    const add = picker.getByRole('button', { name: `加入项目「${docTitle}」（文档 #${docId}）`, exact: true })
    await expect(add).toBeVisible()
    await page.keyboard.insertText('不存在的资料')
    await page.keyboard.press('Enter')
    await expect(picker.getByText('没有匹配的可加入文档')).toBeVisible()
    await picker.getByRole('button', { name: '清除筛选', exact: true }).press('Enter')
    await expect(filter).toBeFocused()
    await expect(add).toBeVisible()

    await page.keyboard.press('Escape')
    await expect(picker).toBeHidden()
    await expect(trigger).toBeFocused()
  }
})

test('adding a document confirms its identity in project details with the existing filter', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const docId = await createDocument(page)
  const docTitle = '校刊定稿'
  await rename(page, docTitle)
  const docKeyword = '活动日程'
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const headers = { Authorization: 'Bearer ' + token }
  const filter = page.getByRole('textbox', { name: '筛选项目内文档' })
  const reopened = page.getByRole('link', { name: '打开刚加入的文档 #' + docId })
  const back = page.getByRole('button', { name: '返回项目', exact: true })

  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 850 })
    const projectId = await createProject(page, request, `校刊资料 ${width}`)
    await page.goto('/projects?' + new URLSearchParams({ project: String(projectId), docKeyword }))
    await page.getByRole('button', { name: '加入已有文档', exact: true }).press('Enter')
    const picker = page.getByRole('dialog', { name: '加入已有文档' })
    await picker.getByRole('button', { name: `加入项目「${docTitle}」（文档 #${docId}）`, exact: true }).press('Enter')

    const result = page.getByRole('region', { name: '加入文档结果' })
    await expect(result).toContainText('文档已加入项目')
    await expect(result).toContainText(`文档 #${docId}`)
    await expect(result).toBeFocused()
    await expect(result).toBeInViewport({ ratio: 1 })
    await expect(page.getByRole('textbox', { name: '筛选项目内文档' })).toHaveValue(docKeyword)
    await expect(page.getByText('没有符合条件且可访问的文档')).toBeVisible()

    await page.keyboard.press('Tab')
    await expect(result.getByRole('link', { name: `打开文档「${docTitle}」（文档 #${docId}）` })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp(`/docs/${docId}(\\?|$)`))
    await expect(title(page)).toHaveText(docTitle)
    if (width === 320) await page.goBack()
    else await back.press('Enter')
    await expect(reopened).toBeFocused()
    await expect(reopened).toBeInViewport({ ratio: 1 })
    await expect(reopened).toContainText(docTitle)
    await expect(filter).toHaveValue(docKeyword)
    await reopened.press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')

    const statePath = '/api/projects/' + projectId + '/documents/' + docId + '/state'
    const hold = Promise.withResolvers()
    await page.route(url => url.pathname === statePath, async route => {
      await hold.promise
      await route.fulfill({ status: 503, json: { code: 503, message: '关联读取失败' } })
    }, { times: 1 })
    try {
      await back.press('Enter')
      await expect(page.getByText('正在核对文档关联…')).toBeVisible()
      await expect(reopened).toHaveCount(0)
      await filter.fill('定稿')
    } finally { hold.resolve() }
    await expect(page.getByRole('alert').filter({ hasText: '暂时无法核对文档关联' })).toBeVisible()
    await expect(filter).toBeFocused()
    await page.getByRole('button', { name: '刷新项目资料' }).press('Enter')
    await expect(reopened).toBeVisible()
    await expect(filter).toHaveValue('定稿')
    await filter.press('Enter')
    const row = page.getByRole('link', { name: docTitle, exact: true })
    await expect(row).toBeVisible()
    await expect(reopened).toHaveCount(0)
    await page.goBack()
    await expect(reopened).toBeVisible()
    await reopened.press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')

    const relation = await request.get(backend + statePath, { headers })
    const { associationId } = (await relation.json()).data
    const removed = await request.delete(backend + statePath.replace('/state', ''), { headers, params: { associationId } })
    expect((await removed.json()).code).toBe(0)
    await page.goBack()
    await expect(page.getByText('刚打开的文档已不在项目中或无法访问。')).toBeVisible()
    await expect(reopened).toHaveCount(0)
    await expect(page.locator('#project-detail')).not.toContainText(docTitle)
  }
})

test('a renamed project document stays reachable outside its original filtered results', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const docId = await createDocument(page)
  const project = await createProject(page, request, '书店采访')
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const path = '/api/projects/' + project + '/documents'
  const added = await request.post(backend + path, {
    headers: { Authorization: 'Bearer ' + token }, data: { docId },
  })
  expect((await added.json()).code).toBe(0)
  const source = '/projects?' + new URLSearchParams({ project: String(project), docKeyword: '走访' })
  const filter = page.getByRole('textbox', { name: '筛选项目内文档' })
  const entry = page.getByRole('link', { name: '重新打开上次查看的文档 #' + docId })
  let reads = 0
  page.on('request', req => { if (new URL(req.url()).pathname === path + '/' + docId + '/state') reads++ })
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 850 })
    await rename(page, '走访旧书店')
    await page.goto(source)
    const row = page.getByRole('link', { name: '走访旧书店', exact: true })
    await row.press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')
    await page.goBack()
    await expect(row).toBeFocused()
    expect(reads).toBe(width === 1280 ? 0 : 1)
    await filter.fill('定稿')
    await row.press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')
    await rename(page, '旧书店定稿')
    if (width === 320) await page.goBack()
    else await page.getByRole('button', { name: '返回项目', exact: true }).press('Enter')
    await expect(entry).toBeFocused()
    await expect(entry).toBeInViewport({ ratio: 1 })
    await expect(entry).toContainText('旧书店定稿')
    await expect(page.getByText('没有符合条件且可访问的文档')).toBeVisible()
    await expect(filter).toHaveValue('定稿')
    await expect(page).toHaveURL(url => url.searchParams.get('docKeyword') === '走访')
    expect(reads).toBe(width === 1280 ? 1 : 2)
    await entry.press('Enter')
    await expect(page).toHaveURL(url => url.pathname === '/docs/' + docId)
    await expect(saved(page)).toHaveText('所有修改已保存')
  }
})

test('browser back keeps the project document when renaming removes the last page', async ({ page, request }) => {
  await page.setViewportSize({ width: 320, height: 640 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const { project, row } = await createReadingFixture(page, request, 20)
  await page.goto('/projects?' + new URLSearchParams({ project: String(project), docKeyword: '书店', docPage: '2' }))
  const filter = page.getByRole('textbox', { name: '筛选项目内文档' })
  await filter.fill('定稿')
  await row.press('Enter')
  await expect(saved(page)).toHaveText('所有修改已保存')
  const original = new URL(page.url()).pathname
  await rename(page, '河岸走访定稿')
  await page.goBack()
  await expect(page).toHaveURL(url => url.searchParams.get('docPage') === '1' && url.searchParams.get('docKeyword') === '书店')
  const returned = page.getByRole('link', { name: /重新打开上次查看的文档/ })
  await expect(returned).toBeFocused()
  await expect(returned).toContainText('河岸走访定稿')
  await expect(filter).toHaveValue('定稿')
  await returned.press('Enter')
  await expect(page).toHaveURL(url => url.pathname === original)
})

test('returning from the editor focuses the same project document among identical titles', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const docTitle = '同名交接记录'
  const docId = await createDocument(page)
  await rename(page, docTitle)
  await page.goto('/home')
  const twinId = await createDocument(page)
  await rename(page, docTitle)
  const projectId = await createProject(page, request, '校刊项目')
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  for (const id of [docId, twinId]) {
    const reply = await request.post(`${backend}/api/projects/${projectId}/documents`, {
      headers: { Authorization: `Bearer ${token}` }, data: { docId: id },
    })
    expect((await reply.json()).code).toBe(0)
  }
  const source = '/projects?' + new URLSearchParams({ project: String(projectId), docKeyword: '交接' })
  const detailPath = url => url.pathname === `/api/projects/${projectId}`
  const overviewFilter = page.getByRole('textbox', { name: '筛选项目名称' })
  const docFilter = page.getByRole('textbox', { name: '筛选项目内文档' })
  const draftNotice = page.getByText('输入尚未提交', { exact: true })
  const projectHeading = page.locator('#project-detail-title')

  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 480 : 850 })
    await page.goto(source)
    const results = page.getByRole('region', { name: '项目文档' })
    const titles = page.locator('#project-detail .ant-list-item-meta-title')
    const original = titles.getByRole('link', { name: docTitle, exact: true })
      .and(page.locator(`a[href^="/docs/${docId}?"]`))
    await expect(titles.getByRole('link', { name: docTitle, exact: true })).toHaveCount(2)
    await expect(results.getByRole('link')).toHaveCount(2)
    await expect(results.getByRole('button', { name: '移出项目' })).toHaveCount(2)
    const originalContext = new RegExp(`我创建的.*文档 #${docId}\\b`)
    await expect(original).toHaveAccessibleDescription(originalContext)
    const originalRow = results.getByRole('listitem').filter({ has: page.locator(`a[href^="/docs/${docId}?"]`) })
    await expect(originalRow.getByRole('button', { name: '移出项目' })).toHaveAccessibleDescription(originalContext)
    await expect(originalRow.locator('time')).toHaveAttribute('datetime', /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/)
    if (width === 320) expect((await original.boundingBox()).height).toBeGreaterThanOrEqual(44)
    await docFilter.fill('校稿')
    await expect(draftNotice).toBeVisible()
    await original.press('Enter')
    await expect(page).toHaveURL(new RegExp(`/docs/${docId}(\\?|$)`))
    expect(decodeURIComponent(page.url())).not.toContain('校稿')
    await page.getByRole('button', { name: '返回项目', exact: true }).press('Enter')
    await expect(docFilter).toHaveValue('校稿')
    await expect(docFilter).toHaveAccessibleDescription('输入尚未提交')
    await expect(page).toHaveURL(url => url.searchParams.get('docKeyword') === '交接')
    await expect(original).toBeFocused()
    await expect(original).toBeInViewport({ ratio: 1 })

    const twin = titles.getByRole('link', { name: docTitle, exact: true })
      .and(page.locator(`a[href^="/docs/${twinId}?"]`))
    await expect(twin).toHaveAccessibleDescription(new RegExp(`我创建的.*文档 #${twinId}\\b`))
    await docFilter.clear()
    await twin.press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')
    await page.goBack()
    await expect(twin).toBeFocused()
    await expect(twin).toBeInViewport({ ratio: 1 })
    await expect(docFilter).toHaveValue('')
    await expect(draftNotice).toBeVisible()
    await expect(page).toHaveURL(url => url.searchParams.get('project') === String(projectId) &&
      url.searchParams.get('docKeyword') === '交接')

    await twin.press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')
    let releaseDetail
    const pendingDetail = new Promise(resolve => { releaseDetail = resolve })
    await page.route(detailPath, async route => {
      await pendingDetail
      await route.continue()
    }, { times: 1 })
    try {
      await page.goBack()
      await expect(overviewFilter).toBeVisible()
      await expect(twin).toHaveCount(0)
      await overviewFilter.fill('继续输入项目名')
    } finally {
      releaseDetail()
    }
    await expect(twin).toBeVisible()
    await expect(overviewFilter).toBeFocused()
    await expect(overviewFilter).toHaveValue('继续输入项目名')

    await twin.press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')
    if (width === 1280) {
      await page.route(detailPath, async route => {
        await route.fulfill({ status: 503, json: { code: 503, message: '项目文档未能加载' } })
      }, { times: 1 })
    } else {
      const headers = { Authorization: 'Bearer ' + token }
      const path = backend + '/api/projects/' + projectId + '/documents/' + twinId
      const relation = await request.get(path + '/state', { headers })
      const { associationId } = (await relation.json()).data
      const removed = await request.delete(path, { headers, params: { associationId } })
      expect((await removed.json()).code).toBe(0)
    }
    await page.goBack()
    await expect(twin).toHaveCount(0)
    await expect(projectHeading).toBeFocused()
    if (width === 1280) {
      await results.getByRole('button', { name: '重试项目资料' }).press('Enter')
      await expect(twin).toBeVisible()
    } else {
      await expect(page.getByText('刚打开的文档已不在项目中或无法访问。')).toBeVisible()
      await expect(original).toBeVisible()
    }
    await expect(docFilter).toHaveValue('')
    await docFilter.press('Enter')
    await expect(page).toHaveURL(url => !url.searchParams.has('docKeyword'))
    await expect(draftNotice).toHaveCount(0)
    await expect(original).toBeVisible()
  }
})

test('the complete title opens in the viewport with reduced motion enabled', async ({ page, request }) => {
  await login(page, await createAccount(request))
  await createDocument(page)
  const documentTitle = '校园阅读节｜长篇场地巡查手记'.repeat(6)
  await rename(page, documentTitle)
  await page.emulateMedia({ reducedMotion: 'reduce' })

  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 850 })
    const trigger = page.getByRole('button', { name: '查看完整标题：' + documentTitle })
    await trigger.press('Enter')
    const fullTitle = page.locator('.editor-full-title')
    await expect(fullTitle).toHaveText(documentTitle)
    await expect(fullTitle).toBeInViewport({ ratio: 1 })
    await trigger.press('Escape')
    await expect(fullTitle).toBeHidden()
    await expect(trigger).toBeFocused()
  }
})

test('document find leaves room to read and opens replacement only when requested', async ({ page, request }) => {
  await login(page, await createAccount(request))
  await createDocument(page)
  await append(page, '地点交接记录。另一个地点交接。')

  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 480 : 850 })
    await page.getByRole('button', { name: '文档内查找', exact: true }).press('Enter')
    const find = page.getByRole('region', { name: '文档内查找与替换' })
    const query = find.getByRole('textbox', { name: '查找本文文字' })
    const previous = find.getByRole('button', { name: '上一处', exact: true })
    const next = find.getByRole('button', { name: '下一处', exact: true })
    const matchCase = find.getByRole('button', { name: '区分大小写' })
    const replace = find.getByRole('button', { name: '替换', exact: true })
    const close = find.getByRole('button', { name: '关闭查找' })
    await expect(query).toBeFocused()
    await query.fill('')
    await expect(find.getByRole('status')).toHaveText('输入文字后查找')
    await query.fill('没有这个词')
    await expect(find.getByRole('status')).toHaveText('没有匹配的文字')
    await expect(previous).toBeDisabled()
    await expect(next).toBeDisabled()
    await query.fill('地点交接')
    await expect(find.getByRole('status')).toHaveText('1 / 2')
    let prior = await query.boundingBox()
    for (const control of [previous, next, matchCase, replace, close]) {
      await page.keyboard.press('Tab')
      await expect(control).toBeFocused()
      const box = await control.boundingBox()
      const rowOffset = box.y + box.height / 2 - prior.y - prior.height / 2
      expect(rowOffset).toBeGreaterThanOrEqual(-2)
      if (Math.abs(rowOffset) <= 2) expect(box.x).toBeGreaterThan(prior.x)
      prior = box
    }
    await query.focus()
    const spaceBelow = await find.evaluate(element => window.innerHeight - element.getBoundingClientRect().bottom)
    expect(spaceBelow).toBeGreaterThanOrEqual(200)
    if (width === 320) {
      await expect(next.locator('.document-find-step-label')).toBeHidden()
      for (const control of [query, previous, next, matchCase, replace, close]) {
        expect((await control.boundingBox()).height).toBeGreaterThanOrEqual(44)
      }
      await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
    } else {
      expect((await find.boundingBox()).height).toBeLessThan(80)
    }
    await query.press('Enter')
    await expect(find.getByRole('status')).toHaveText('2 / 2')
    await query.press('Shift+Enter')
    await expect(find.getByRole('status')).toHaveText('1 / 2')

    const replacement = find.getByRole('textbox', { name: '替换为' })
    await expect(replacement).toHaveCount(0)
    await replace.press('Enter')
    await expect(replacement).toBeFocused()
    await expect(close).toBeInViewport({ ratio: 1 })
    if (width === 320) await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
    await find.getByRole('button', { name: '收起替换', exact: true }).press('Enter')
    await expect(replacement).toHaveCount(0)
    await expect(query).toHaveValue('地点交接')
    await page.keyboard.press('Escape')
    await expect(find).toBeHidden()
    await expect(editor(page)).toBeFocused()
  }
})

test('closing document find keeps a newer writing selection and still lets the reader return to a match', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const find = page.getByRole('region', { name: '文档内查找与替换' })
  const query = find.getByRole('textbox', { name: '查找本文文字' })
  const open = page.getByRole('button', { name: '文档内查找', exact: true })
  const start = '交接清单纪录。'
  const end = '下班前补写这段。'
  const writingSelection = () => page.evaluate(() => window.getSelection().toString())

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await createDocument(page)
    const paragraphs = editor(page).locator('p')
    await editor(page).click()
    await page.keyboard.insertText(`${start}\n${end}`)
    await expect(paragraphs).toHaveText([start, end])
    await expect(saved(page)).toHaveText('所有修改已保存')
    await open.press('Enter')
    await query.fill('交接清单')
    await expect(find.getByRole('status')).toHaveText('1 / 1')
    await paragraphs.last().click()
    await page.keyboard.press('End')
    await find.getByRole('button', { name: '关闭查找' }).click()
    await expect(editor(page)).toBeFocused()
    expect(await writingSelection()).toBe('')
    await page.keyboard.insertText('已核对')
    await expect(saved(page)).toHaveText('所有修改已保存')
    await expect(paragraphs.first()).toHaveText(start)
    await expect(paragraphs.last()).toHaveText(end + '已核对')
    await page.reload()
    await expect(paragraphs.first()).toHaveText(start)
    await expect(paragraphs.last()).toHaveText(end + '已核对')
    await expect(saved(page)).toHaveText('所有修改已保存')

    await open.press('Enter')
    await query.fill('交接清单')
    await paragraphs.last().click()
    await page.keyboard.press('End')
    for (const _ of '已核对') await page.keyboard.press('Shift+ArrowLeft')
    const selected = await query.evaluate(input => {
      const text = window.getSelection().toString()
      input.focus()
      return text
    })
    expect(selected).toBe('已核对')
    await page.keyboard.press('Escape')
    await expect(editor(page)).toBeFocused()
    expect(await writingSelection()).toBe('已核对')

    await open.press('Enter')
    await query.fill('没有这个词')
    await expect(find.getByRole('status')).toHaveText('没有匹配的文字')
    await query.fill('交接清单')
    await paragraphs.last().click()
    await page.keyboard.press('End')
    await query.press('Enter')
    await page.keyboard.press('Escape')
    await expect(editor(page)).toBeFocused()
    expect(await writingSelection()).toBe('交接清单')
    await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
    await page.getByRole('button', { name: '返回文档列表' }).press('Enter')
  }
})

test('find opens on the selected occurrence and replace current saves only that occurrence', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const word = '校刊交接'
  const lines = ['开篇·' + word,
    ...Array.from({ length: 42 }, () => '记录志愿者签到、书目归还与场地整理。'), '收尾·' + word]
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 480 : 850 })
    await createDocument(page)
    await editor(page).click()
    await page.keyboard.insertText(lines.join('\n'))
    await expect(saved(page)).toHaveText('所有修改已保存')
    const paragraphs = editor(page).locator('p')
    const end = paragraphs.last()
    await end.click()
    await page.keyboard.press('End')
    for (const _ of word) await page.keyboard.press('Shift+ArrowLeft')
    await page.keyboard.press('Control+f')
    const find = page.getByRole('region', { name: '文档内查找与替换' })
    const query = find.getByRole('textbox', { name: '查找本文文字' })
    await expect(query).toBeFocused()
    await expect(query).toHaveValue(word)
    await expect(find.getByRole('status')).toHaveText('2 / 2')
    await expect(end).toBeInViewport({ ratio: 1 })
    await query.press('Enter')
    await expect(find.getByRole('status')).toHaveText('1 / 2')
    await query.press('Shift+Enter')
    await expect(find.getByRole('status')).toHaveText('2 / 2')
    await query.press('Escape')
    await page.keyboard.press('Control+f')
    await expect(find.getByRole('status')).toHaveText('2 / 2')
    await find.getByRole('button', { name: '替换', exact: true }).press('Enter')
    await find.getByRole('textbox', { name: '替换为', exact: true }).fill('交接已核对')
    await find.getByRole('button', { name: '替换当前', exact: true }).press('Enter')
    await expect(end).toHaveText('收尾·交接已核对')
    await expect(saved(page)).toHaveText('所有修改已保存')
    await page.reload()
    await expect(paragraphs.first()).toHaveText('开篇·' + word)
    await expect(end).toHaveText('收尾·交接已核对')
    await page.getByRole('button', { name: '返回文档列表' }).press('Enter')
  }
})

test('clicking the paper below a short draft reveals the writing line before typing', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const writing = editor(page)
  const line = writing.locator('p').first()
  const visible = () => line.evaluate(el => {
    const rect = el.getBoundingClientRect()
    const toolbar = document.querySelector('.editor-format-controls').getBoundingClientRect()
    return rect.top >= toolbar.bottom && rect.bottom <= innerHeight &&
      el.contains(document.elementFromPoint(rect.left + 4, rect.top + 8))
  })
  for (const [width, height, expanded] of [[1280, 850, false], [320, 640, false], [320, 640, true]]) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    await createDocument(page)
    if (expanded) await page.locator('.editor-format-toggle').click()
    let draft = ''
    for (const text of ['沿河岸向北', '，看见书店。']) {
      await page.mouse.move(width / 2, height - 112)
      await page.mouse.wheel(0, 200)
      if (width === 320) await expect.poll(visible).toBe(false)
      await page.mouse.click(width / 2, height - 210)
      await expect(writing).toBeFocused()
      await expect.poll(visible).toBe(true)
      await page.keyboard.insertText(text)
      draft += text
      await expect(line).toHaveText(draft)
      await expect(saved(page)).toHaveText('所有修改已保存')
      expect(await visible()).toBe(true)
    }
    await page.reload()
    await expect(line).toHaveText(draft)
    await page.goto('/home')
  }
})

test('keyboard proofreading keeps the caret and backward selection below sticky editor controls', async ({ page, request }) => {
  await login(page, await createAccount(request))
  await createDocument(page)
  const body = editor(page)
  const lines = Array.from({ length: 80 }, (_, i) => '走访第 ' + (i + 1) + ' 段。沿河岸向北。')
  await body.click()
  await body.evaluate((element, text) => document.execCommand('insertText', false, text), lines.join('\n'))
  await expect(saved(page)).toHaveText('所有修改已保存')
  const start = body.locator('p').nth(39)
  const destination = body.locator('p').nth(34)
  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    for (const mode of width === 320 ? ['normal', 'expanded', 'find'] : ['normal', 'find']) {
      if (mode === 'expanded') await page.locator('.editor-format-toggle').click()
      if (mode === 'find') await page.getByRole('button', { name: '文档内查找', exact: true }).click()
      const selector = mode === 'find' ? '[data-document-find-panel]' : '.editor-format-controls'
      const controls = page.locator(selector)
      await expect(controls).toBeVisible()
      for (const selecting of [false, true]) {
        await start.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }))
        const bar = await controls.boundingBox()
        await start.evaluate((el, top) => window.scrollBy({
          top: el.getBoundingClientRect().top - top, behavior: 'instant',
        }), bar.y + bar.height + 70)
        const box = await start.boundingBox()
        await page.mouse.click(box.x + 96, box.y + 12)
        for (let i = 0; i < 5; i++) await page.keyboard.press(selecting ? 'Shift+ArrowUp' : 'ArrowUp')
        await expect.poll(() => destination.evaluate((line, controlsSelector) => {
          const sticky = document.querySelector(controlsSelector)
          const selection = window.getSelection()
          if (!line.contains(selection.focusNode)) return false
          const range = document.createRange()
          range.setStart(selection.focusNode, selection.focusOffset)
          range.collapse(true)
          const rect = range.getBoundingClientRect()
          return rect.top >= sticky.getBoundingClientRect().bottom && rect.bottom <= window.innerHeight &&
            line.contains(document.elementFromPoint(rect.x, rect.y + 5))
        }, selector)).toBe(true)
        if (selecting) {
          expect(await start.evaluate(el => el.contains(window.getSelection().anchorNode))).toBe(true)
          expect(await page.evaluate(() => String(window.getSelection()))).toContain(lines[37])
        } else {
          await page.keyboard.type('A')
          await expect(destination).toContainText('A')
          await page.keyboard.press('Backspace')
          await expect(destination).toHaveText(lines[34])
        }
      }
      if (mode === 'find') await page.getByRole('button', { name: '关闭查找' }).click()
    }
  }
})

test('format controls and pending image insertion preserve the current writing position', async ({ page, request }, testInfo) => {
  await login(page, await createAccount(request))
  await createDocument(page)
  const body = Array.from({ length: 48 }, (_, index) =>
    `${index + 1} 记录志愿者接待、书目归还与场地整理。仅用于编辑验收。`).join('\n')
  await editor(page).click()
  await editor(page).evaluate((element, text) => document.execCommand('insertText', false, text), body)

  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 850 })
    const paragraph = editor(page).locator('p').filter({ hasText: width === 1280 ? /^47 / : /^35 / })
    await expect(paragraph).toBeVisible()
    await expect(saved(page)).toHaveText('所有修改已保存')
    await paragraph.click()
    await page.keyboard.press('End')
    await page.keyboard.press('Shift+Home')
    const selection = await page.evaluate(() => window.getSelection().toString())
    expect(selection).toContain('验收')
    let position = await page.evaluate(() => window.scrollY)
    expect(position).toBeGreaterThan(300)
    const controls = page.locator('.editor-format-controls')
    await expect(controls).toBeInViewport()

    const bold = page.getByRole('button', { name: '粗体' })
    if (width === 320) {
      const toggle = page.getByRole('button', { name: '格式工具' })
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await controls.evaluate(element => {
        const top = window.getSelection().getRangeAt(0).getBoundingClientRect().top
        window.scrollBy({ top: top - element.getBoundingClientRect().bottom - 36, behavior: 'instant' })
      })
      await page.keyboard.press('Shift+Tab')
      await expect(toggle).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await expect(toggle).toBeFocused()
      expect(await page.evaluate(() => String(window.getSelection()))).toBe(selection)
      await expect.poll(() => controls.evaluate(element => {
        const bounds = window.getSelection().getRangeAt(0).getBoundingClientRect()
        return bounds.top >= element.getBoundingClientRect().bottom && bounds.bottom <= window.innerHeight
      })).toBe(true)
      position = await page.evaluate(() => window.scrollY)
      for (let step = 0; step < 8 && !await bold.evaluate(button => button === document.activeElement); step += 1) {
        await page.keyboard.press('Tab')
      }
      await expect(bold).toBeFocused()
      await page.keyboard.press('Enter')
    } else {
      await bold.click()
    }

    const formatted = paragraph.locator('strong')
    await expect(formatted).toHaveText(selection)
    await expect(formatted).toBeInViewport()
    const controlsBounds = await controls.boundingBox()
    const textBounds = await formatted.boundingBox()
    expect(textBounds.y).toBeGreaterThan(controlsBounds.y + controlsBounds.height)
    expect(await page.evaluate(() => window.scrollY)).toBeGreaterThanOrEqual(position - 120)
    await expect(saved(page)).toHaveText('所有修改已保存')
    if (width === 1280) {
      await page.screenshot({ path: testInfo.outputPath('format-after-1280.png') })
    } else {
      const toggle = page.getByRole('button', { name: '格式工具' })
      await page.keyboard.press('Escape')
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await formatted.evaluate(element => {
        window.scrollBy({ top: element.getBoundingClientRect().top - 510, behavior: 'instant' })
      })
      await expect(formatted).toBeInViewport({ ratio: 1 })
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await expect(formatted).toBeInViewport({ ratio: 1 })

      await page.keyboard.press('Escape')
      await expect(toggle).toHaveAttribute('aria-expanded', 'false')
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
      await toggle.click()
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      expect(await page.evaluate(() => window.scrollY)).toBe(0)

      await toggle.click()
      await formatted.click()
      await page.keyboard.press('End')
      await controls.evaluate(element => {
        const top = window.getSelection().getRangeAt(0).getBoundingClientRect().top
        window.scrollBy({ top: top - element.getBoundingClientRect().bottom - 36, behavior: 'instant' })
      })
      await page.keyboard.press('Shift+Tab')
      await expect(toggle).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      await expect.poll(() => controls.evaluate(element => {
        const selection = window.getSelection()
        const caret = selection.getRangeAt(0).getBoundingClientRect()
        return selection.isCollapsed && caret.height > 0
          && caret.top >= element.getBoundingClientRect().bottom && caret.bottom <= window.innerHeight
      })).toBe(true)
    }
    await page.reload()
    await expect(formatted).toHaveText(selection)
    const imageCount = await editor(page).locator('img').count()
    const uploaded = Promise.withResolvers()
    await page.route(url => url.pathname === '/api/upload/image', async route => {
      await uploaded.promise
      await route.continue()
    }, { times: 1 })
    try {
      await expect(saved(page)).toHaveText('所有修改已保存')
      await editor(page).focus()
      await page.keyboard.press('Control+Home')
      await editor(page).evaluate((element, encoded) => {
        const clipboard = new DataTransfer()
        const image = Uint8Array.from(atob(encoded), character => character.charCodeAt(0))
        clipboard.items.add(new File([image], 'checker.png', { type: 'image/png' }))
        element.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clipboard, bubbles: true, cancelable: true }))
      }, checkerImageBase64)
      await expect(saved(page)).toHaveText('正在上传图片')
      if (width === 1280) {
        await page.keyboard.press('Control+End')
        await page.keyboard.insertText(' 文末续写。')
        uploaded.resolve()
        await expect(editor(page).locator('img')).toHaveCount(imageCount + 1)
        await expect(saved(page)).toHaveText('所有修改已保存')
        await page.keyboard.insertText(' 图片回来后继续。')
        await expect(editor(page).locator('p').last()).toContainText('文末续写。 图片回来后继续。')
      } else {
        await page.getByRole('button', { name: '文档内查找' }).press('Enter')
        const find = page.getByRole('textbox', { name: '查找本文文字' })
        await find.fill('志愿者')
        uploaded.resolve()
        await expect(editor(page).locator('img')).toHaveCount(imageCount + 1)
        await expect(saved(page)).toHaveText('所有修改已保存')
        await expect(find).toBeFocused()
        await expect(find).toHaveValue('志愿者')
      }
    } finally { uploaded.resolve() }
    await expect(saved(page)).toHaveText('所有修改已保存')
  }
})

test('saving a link returns the keyboard to the writing position at desktop and narrow widths', async ({ page, request }, testInfo) => {
  await login(page, await createAccount(request))
  const writing = editor(page)
  const paragraph = writing.locator('p').first()
  const tooltip = page.locator('.ql-tooltip')
  const editLink = tooltip.getByRole('button', { name: '编辑链接' })
  const address = tooltip.getByRole('textbox', { name: '链接地址' })
  const selectedText = () => page.evaluate(() => window.getSelection().toString())
  const caret = () => page.evaluate(() => {
    const selection = window.getSelection()
    return { offset: selection.anchorOffset, text: selection.anchorNode?.textContent }
  })
  const moveCaretAndOpenLink = () => editLink.evaluate(button => {
    // Open the existing preview before Quill handles the native selectionchange.
    const selection = document.getSelection()
    selection.modify('move', 'forward', 'character')
    const position = { offset: selection.anchorOffset, text: selection.anchorNode?.textContent }
    button.focus()
    button.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    return position
  })

  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 1280 ? 850 : 640 })
    await page.goto('/home')
    await createDocument(page)
    await append(page, 'Reference title · End')
    await writing.press('Home')
    for (let i = 0; i < 'Reference title'.length; i++) await page.keyboard.press('Shift+ArrowRight')
    await expect.poll(selectedText).toBe('Reference title')
    await page.keyboard.press('Control+k')
    await expect(address).toBeFocused()
    await address.fill('https://example.com/original')
    await address.press('Enter')
    const link = paragraph.getByRole('link', { name: 'Reference title' })
    await expect(link).toHaveAttribute('href', 'https://example.com/original')
    await expect(writing).toBeFocused()
    await expect.poll(selectedText).toBe('Reference title')

    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowRight')
    await expect(editLink).toBeVisible()
    await expect.poll(caret).toEqual({ offset: 1, text: 'Reference title' })
    const originalCaret = await moveCaretAndOpenLink()
    expect(originalCaret).toEqual({ offset: 2, text: 'Reference title' })
    await expect(address).toBeFocused()
    await address.fill('无效地址')
    await address.press('Enter')
    await expect(tooltip.getByRole('alert')).toContainText('请输入有效网址')
    await expect(address).toBeFocused()
    await expect(address).toHaveAttribute('aria-invalid', 'true')
    await expect(link).toHaveAttribute('href', 'https://example.com/original')
    await page.screenshot({ path: testInfo.outputPath(`invalid-link-${width}.png`) })

    await address.press('Escape')
    await expect(tooltip).toBeHidden()
    await expect(writing).toBeFocused()
    await expect.poll(caret).toEqual(originalCaret)
    await page.keyboard.press('ArrowRight')
    await expect(editLink).toBeVisible()
    await expect.poll(caret).toEqual({ offset: 3, text: 'Reference title' })
    const updatedCaret = await moveCaretAndOpenLink()
    expect(updatedCaret).toEqual({ offset: 4, text: 'Reference title' })
    await expect(address).toBeFocused()
    await address.fill('https://example.com/updated')
    if (width === 1280) await address.press('Enter')
    else await tooltip.getByRole('button', { name: '保存链接' }).press('Enter')
    await expect(tooltip).toBeHidden()
    await expect(writing).toBeFocused()
    await expect.poll(caret).toEqual(updatedCaret)
    await expect(link).toHaveAttribute('href', 'https://example.com/updated')
    await page.keyboard.insertText('✓')
    await expect(paragraph).toHaveText('Refe✓rence title · End')
    await expect(saved(page)).toHaveText('所有修改已保存')
    await page.screenshot({ path: testInfo.outputPath(`resumed-writing-${width}.png`) })

    await page.reload()
    await expect(paragraph).toHaveText('Refe✓rence title · End')
    await expect(paragraph.getByRole('link', { name: 'Refe✓rence title' })).toHaveAttribute('href', 'https://example.com/updated')
  }
})

test('a changed link needs review before a collaborator can save over it', async ({ page, browser, request }) => {
  await login(page, await createAccount(request))
  const member = await createAccount(request)
  const context = await browser.newContext({ baseURL: new URL(page.url()).origin })
  const peer = await context.newPage()
  const address = tab => tab.getByRole('textbox', { name: '链接地址' })
  const link = tab => editor(tab).locator('a')
  const review = page.getByRole('button', { name: '已核对，继续编辑' })
  const tooltip = page.locator('.ql-tooltip')
  const edit = async (tab, text) => {
    await editor(tab).press('Control+Home')
    await tab.keyboard.press('ArrowRight')
    await tab.keyboard.press('Control+k')
    await expect(address(tab)).toBeFocused()
    await address(tab).fill(text)
  }
  const change = async value => {
    await edit(peer, value)
    await address(peer).press('Enter')
    await expect(saved(peer)).toHaveText('所有修改已保存')
    if (value) await expect(link(page)).toHaveAttribute('href', value)
    else await expect(link(page)).toHaveCount(0)
  }
  const first = 'https://example.com/first'
  const mine = 'https://example.com/draft'
  const theirs = 'https://example.com/updated'
  try {
    await login(peer, member)
    for (const [width, height] of [[1280, 850], [320, 640]]) {
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
      await page.goto('/home')
      const id = await createDocument(page)
      await grantEditor(page, request, id, member.username)
      await append(page, '书店资料')
      await page.keyboard.press('Shift+Home')
      await page.keyboard.press('Control+k')
      await address(page).fill(first)
      await address(page).press('Enter')
      await expect(saved(page)).toHaveText('所有修改已保存')
      await peer.goto('/docs/' + id)
      await expect(saved(peer)).toHaveText('所有修改已保存')
      await expect(link(peer)).toHaveAttribute('href', first)
      await edit(page, mine)
      await change(theirs)
      await expect(address(page)).toBeFocused()
      await expect(address(page)).toHaveValue(mine)
      await expect(tooltip.getByRole('alert')).toContainText(theirs)
      await expect(review).toBeInViewport({ ratio: 1 })
      await address(page).press('Enter')
      const save = tooltip.getByRole('button', { name: '保存链接' })
      await expect(save).toBeDisabled()
      await save.click({ force: true })
      await expect(link(page)).toHaveAttribute('href', theirs)
      await expect(address(page)).toHaveValue(mine)
      await page.keyboard.press('Tab')
      await expect(review).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(address(page)).toBeFocused()
      await expect(save).toBeEnabled()
      await change('')
      await expect(tooltip.getByRole('alert')).toContainText('已被移除')
      await address(page).fill(mine + '-2')
      await address(page).press('Enter')
      await expect(link(page)).toHaveCount(0)
      await expect(address(page)).toHaveValue(mine + '-2')
      await review.click()
      await address(page).press('Enter')
      await expect(editor(page)).toBeFocused()
      await expect(link(peer)).toHaveAttribute('href', mine + '-2')

      await edit(page, first)
      await change(theirs)
      await address(page).press('Escape')
      await expect(editor(page)).toBeFocused()
      await expect(tooltip).toBeHidden()
      await page.keyboard.press('ArrowRight')
      await expect(tooltip.getByRole('button', { name: '编辑链接' })).toBeVisible()
      await page.keyboard.press('Tab')
      await expect(tooltip.getByRole('button', { name: '编辑链接' })).toBeFocused()
      await change(first)
      await expect(tooltip).toBeHidden()
      await expect(editor(page)).toBeFocused()

      await edit(page, mine)
      await editor(peer).press('Control+Home')
      await peer.keyboard.press('Shift+End')
      await peer.keyboard.press('Control+b')
      await expect(editor(page).locator('strong')).toHaveText('书店资料')
      await expect(review).toBeHidden()
      await address(page).press('Enter')
      await expect(link(peer)).toHaveAttribute('href', mine)
      await page.reload()
      await expect(link(page)).toHaveAttribute('href', mine)
      await expect(editor(page).locator('strong')).toHaveText('书店资料')
    }
  } finally {
    await context.close()
  }
})

test('the link shortcut reopens an existing address and only removes it on request', async ({ page, request }, testInfo) => {
  await login(page, await createAccount(request))
  const writing = editor(page)
  const paragraph = writing.locator('p').first()
  const tooltip = page.locator('.ql-tooltip')
  const address = tooltip.getByRole('textbox', { name: '链接地址' })
  const link = paragraph.getByRole('link', { name: 'Reference title' })
  const selectedText = () => page.evaluate(() => window.getSelection().toString())

  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 1280 ? 850 : 640 })
    await page.goto('/home')
    await createDocument(page)
    await append(page, 'Reference title · End')
    await writing.press('Home')
    for (let i = 0; i < 'Reference title'.length; i++) await page.keyboard.press('Shift+ArrowRight')
    await page.keyboard.press('Control+k')
    await expect(address).toBeFocused()
    await address.fill('https://example.com/original')
    await address.press('Enter')
    await expect.poll(selectedText).toBe('Reference title')
    await expect(link).toHaveAttribute('href', 'https://example.com/original')

    await page.keyboard.press('Control+k')
    await expect(address).toBeFocused()
    await expect(address).toHaveValue('https://example.com/original')
    await expect(link).toHaveAttribute('href', 'https://example.com/original')
    await page.screenshot({ path: testInfo.outputPath(`reopen-link-${width}.png`) })
    await address.press('Escape')
    await expect(writing).toBeFocused()
    await expect.poll(selectedText).toBe('Reference title')
    await expect(link).toHaveAttribute('href', 'https://example.com/original')

    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Control+k')
    await expect(address).toBeFocused()
    await expect(address).toHaveValue('https://example.com/original')
    await address.press('Escape')
    await expect(writing).toBeFocused()

    await page.keyboard.press('Shift+ArrowRight')
    await page.keyboard.press('Shift+ArrowRight')
    const selectedPart = await selectedText()
    expect(selectedPart).toHaveLength(2)
    await page.keyboard.press('Control+k')
    await expect(address).toBeFocused()
    await expect(address).toHaveValue('https://example.com/original')
    await address.fill('https://example.com/updated')
    await address.press('Enter')
    await expect(writing).toBeFocused()
    await expect.poll(selectedText).toBe(selectedPart)
    await expect(link).toHaveAttribute('href', 'https://example.com/updated')
    await expect(saved(page)).toHaveText('所有修改已保存')

    await page.reload()
    await expect(link).toHaveAttribute('href', 'https://example.com/updated')
    await expect(writing).toHaveAttribute('contenteditable', 'true')
    await writing.press('Home')
    await page.keyboard.press('ArrowRight')
    const removeLink = tooltip.getByRole('button', { name: '移除链接' })
    await expect(removeLink).toBeVisible()
    await removeLink.press('Enter')
    await expect(link).toHaveCount(0)
    await expect(paragraph).toHaveText('Reference title · End')
    await expect(saved(page)).toHaveText('所有修改已保存')
  }
})

test('Tab reaches the visible link preview actions without changing the document', async ({ page, request }, testInfo) => {
  await login(page, await createAccount(request))
  const writing = editor(page)
  const tooltip = page.locator('.ql-tooltip')
  const address = tooltip.getByRole('textbox', { name: '链接地址' })
  const editLink = tooltip.getByRole('button', { name: '编辑链接' })
  const removeLink = tooltip.getByRole('button', { name: '移除链接' })
  const link = writing.getByRole('link', { name: 'Reference title', exact: true })
  const caret = () => page.evaluate(() => document.getSelection().anchorOffset)

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.goto('/home')
    await createDocument(page)
    await append(page, 'Reference title · End')
    await writing.press('Home')
    for (let i = 0; i < 'Reference title'.length; i++) await page.keyboard.press('Shift+ArrowRight')
    await page.keyboard.press('Control+k')
    await address.fill('https://example.com/original')
    await address.press('Enter')
    await expect(link).toHaveAttribute('href', 'https://example.com/original')
    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowRight')
    await page.keyboard.press('ArrowRight')
    await expect(editLink).toBeVisible()
    await expect.poll(caret).toBe(2)

    await page.keyboard.press('Tab')
    await expect(editLink).toBeFocused()
    await expect(editLink).toBeInViewport({ ratio: 1 })
    expect(await writing.textContent()).toBe('Reference title · End')
    await page.screenshot({ path: testInfo.outputPath(`link-tab-edit-${width}.png`) })
    await page.keyboard.press('Tab')
    await expect(removeLink).toBeFocused()
    await expect(removeLink).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Escape')
    await expect(tooltip).toBeHidden()
    await expect(writing).toBeFocused()
    await expect.poll(caret).toBe(2)
    expect(await writing.textContent()).toBe('Reference title · End')

    await page.keyboard.press('ArrowRight')
    await expect(editLink).toBeVisible()
    await page.keyboard.press('Tab')
    await expect(editLink).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(address).toBeFocused()
    await expect(address).toHaveValue('https://example.com/original')
    await page.keyboard.press('Tab')
    await expect(tooltip.getByRole('button', { name: '保存链接' })).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(writing).toBeFocused()
    await expect.poll(caret).toBe(3)
    await expect(link).toHaveAttribute('href', 'https://example.com/original')

    await page.keyboard.press('ArrowRight')
    await expect(editLink).toBeVisible()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await expect(removeLink).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(tooltip).toBeHidden()
    await expect(link).toHaveCount(0)
    await expect(writing).toBeFocused()
    expect(await writing.textContent()).toBe('Reference title · End')
    await page.keyboard.press('End')
    await page.keyboard.press('Tab')
    expect(await writing.textContent()).toBe('Reference title · End\t')
  }
})

test('the document outline keeps reading context and distinguishes repeated headings', async ({ page, request }, testInfo) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const headers = { Authorization: `Bearer ${token}` }
  const headings = ['活动目标', '志愿者排班', '图书交接', '活动收尾']
  const ops = headings.flatMap((name, index) => [
    { insert: name }, { insert: '\n', attributes: { header: index === 0 || index === 3 ? 1 : index + 1 } },
    { insert: '请确认签到、场地安排及资料交接。\n'.repeat(12) },
  ])
  async function importOutline(title, ops) {
    const response = await request.post(`${backend}/api/doc/import`, {
      headers: { ...headers, 'Idempotency-Key': randomUUID() },
      multipart: { file: { name: '目录.copage.json', mimeType: 'application/json',
        buffer: Buffer.from(JSON.stringify({ format: 'copage', version: 1, title, content: { ops } })) } },
    })
    const imported = await response.json()
    expect(imported.code).toBe(0)
    return imported.data.id
  }
  const documentId = await importOutline('活动手册', ops)
  const repeated = [['校刊采访', 1], ['审阅清单', 2], ['资料归档', 1], ['审阅清单', 2], ['审阅清单', 2]]
  const repeatedOps = repeated.flatMap(([label, header]) => [{ insert: label }, { insert: '\n', attributes: { header } },
    { insert: '请对照校刊要求，核对引文和记录。\n'.repeat(18) }])
  const repeatedDocumentId = await importOutline('校刊手册', repeatedOps)
  const longHeadings = Array.from({ length: 24 }, (_, index) => `第 ${index + 1} 章采编步骤`)
  const longDocumentId = await importOutline('四月刊采编手册', [
    { insert: '这份手册记录从选题到归档的步骤。\n'.repeat(20) },
    ...longHeadings.flatMap(label => [{ insert: label }, { insert: '\n', attributes: { header: 1 } },
      { insert: '核对原始资料，记录负责人和交接日期。\n'.repeat(12) }]),
  ])
  const dialog = page.getByRole('dialog', { name: '文档目录' })
  const more = page.getByRole('button', { name: '更多文档操作' })
  async function openOutline() {
    await more.press('Enter')
    await page.getByRole('menuitem', { name: '文档目录' }).press('Enter')
    await expect(dialog).toBeVisible()
  }

  await page.emulateMedia({ reducedMotion: 'reduce' })
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 480 : 850 })
    await page.goto(`/docs/${documentId}`)
    await expect(saved(page)).toHaveText('所有修改已保存')
    await openOutline()
    const first = dialog.getByRole('button', { name: headings[0], exact: true })
    const last = dialog.getByRole('button', { name: headings.at(-1), exact: true })
    await expect(dialog.getByRole('navigation').getByRole('button')).toHaveText(headings)
    await expect(dialog.getByRole('button', { name: headings[2], exact: true })).toHaveAttribute('aria-description', '3 级标题')
    await expect(first).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(more).toBeFocused()
    await openOutline()
    await expect(first).toBeFocused()
    for (const _ of headings.slice(1)) await page.keyboard.press('Tab')
    await expect(last).toBeFocused()
    await page.keyboard.press('Enter')
    const target = editor(page).getByRole('heading', { name: headings.at(-1), exact: true })
    await expect(dialog).toHaveCount(0)
    await expect(editor(page)).toBeFocused()
    await expect.poll(() => target.evaluate(heading => heading.contains(document.getSelection()?.anchorNode))).toBe(true)
    await expect(target).toBeInViewport({ ratio: 1 })
    expect(await target.evaluate(element => element.getBoundingClientRect().top)).toBeGreaterThan(
      await page.locator('.editor-status-row').evaluate(element => element.getBoundingClientRect().bottom),
    )
    const stored = await request.get(`${backend}/api/doc/${documentId}`, { headers })
    expect((await stored.json()).data.revision).toBe(0)

    await page.setViewportSize({ width, height: width === 320 ? 640 : 850 })
    await page.goto(`/docs/${repeatedDocumentId}`)
    await expect(saved(page)).toHaveText('所有修改已保存')
    const expectedEntries = ['审阅清单 校刊采访 · 第 1 处', '审阅清单 资料归档 · 第 2 处', '审阅清单 资料归档 · 第 3 处']
    for (const [index, tabCount] of [1, 2, 1].entries()) {
      await openOutline()
      if (index === 0) {
        await expect(dialog.getByRole('button', { name: '校刊采访', exact: true })).toBeFocused()
      } else {
        const current = dialog.getByRole('button', { name: expectedEntries[index - 1], exact: true })
        await expect(current).toBeFocused()
        await expect(current).toHaveAttribute('aria-current', 'location')
        await expect(dialog.locator('[aria-current="location"]')).toHaveCount(1)
      }
      await expect(dialog.getByRole('button', { name: '资料归档', exact: true })).toBeVisible()
      for (let tab = 0; tab < tabCount; tab++) await page.keyboard.press('Tab')
      const entry = dialog.getByRole('button', { name: expectedEntries[index], exact: true })
      await expect(entry).toBeFocused()
      await expect(entry).toHaveAccessibleDescription('2 级标题')
      if (index === 0) await page.screenshot({ path: testInfo.outputPath(`duplicate-outline-after-${width}.png`) })
      await page.keyboard.press('Enter')
      await expect(dialog).toHaveCount(0)
      await expect(editor(page)).toBeFocused()
      const destination = editor(page).getByRole('heading', { name: '审阅清单', exact: true }).nth(index)
      await expect.poll(() => destination.evaluate(element => element.contains(document.getSelection()?.anchorNode))).toBe(true)
      await expect(destination).toBeInViewport({ ratio: 1 })
    }
    const repeatedDocument = await request.get(`${backend}/api/doc/${repeatedDocumentId}`, { headers })
    expect((await repeatedDocument.json()).data.revision).toBe(0)

    await page.goto(`/docs/${longDocumentId}`)
    await expect(saved(page)).toHaveText('所有修改已保存')
    await openOutline()
    await expect(dialog.getByRole('button', { name: longHeadings[0], exact: true })).toBeFocused()
    await expect(dialog.locator('[aria-current="location"]')).toHaveCount(0)
    await page.keyboard.press('Escape')
    await expect(more).toBeFocused()

    const reading = editor(page).getByRole('heading', { name: longHeadings[19], exact: true })
    await reading.evaluate(element => element.scrollIntoView({ block: 'start', behavior: 'instant' }))
    const position = await page.evaluate(() => window.scrollY)
    await openOutline()
    const current = dialog.getByRole('button', { name: longHeadings[19], exact: true })
    await expect(current).toHaveAttribute('aria-current', 'location')
    await expect(current).toBeFocused()
    await expect(current).toBeInViewport({ ratio: 1 })
    expect(await page.evaluate(() => window.scrollY)).toBe(position)
    await page.keyboard.press('Escape')
    await expect(more).toBeFocused()
    expect(await page.evaluate(() => window.scrollY)).toBe(position)

    await openOutline()
    await expect(current).toBeFocused()
    await page.keyboard.press('Tab')
    const next = dialog.getByRole('button', { name: longHeadings[20], exact: true })
    await expect(next).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(dialog).toHaveCount(0)
    await expect(editor(page).getByRole('heading', { name: longHeadings[20], exact: true })).toBeInViewport({ ratio: 1 })
    await openOutline()
    await expect(next).toHaveAttribute('aria-current', 'location')
    await expect(next).toBeFocused()
    const longDocument = await request.get(`${backend}/api/doc/${longDocumentId}`, { headers })
    expect((await longDocument.json()).data.revision).toBe(0)
  }

  await page.goto('/home')
  await createDocument(page)
  await openOutline()
  await expect(dialog.getByText(/正文还没有章节标题/)).toBeVisible()
  await expect(dialog.getByRole('button', { name: '关闭目录' })).toBeFocused()
})

test('replace current follows the selected match through composition and waits after a peer changes it', async ({ page, request }, testInfo) => {
  await login(page, await createAccount(request))
  const account = await createAccount(request)
  const otherBrowser = await chromium.launch({ channel: testInfo.project.use.channel })
  try {
    const peer = await otherBrowser.newPage({ baseURL: process.env.COPAGE_E2E_FRONTEND_ORIGIN })
    await login(peer, account)
    const wire = await page.context().newCDPSession(page)
    const find = page.getByRole('region', { name: '文档内查找与替换' })
    const query = find.getByRole('textbox', { name: '查找本文文字' })
    const field = find.getByRole('textbox', { name: '替换为' })
    const replace = find.getByRole('button', { name: '替换当前' })
    const compose = async () => {
      await field.fill('')
      await wire.send('Input.imeSetComposition', { text: 'yi', selectionStart: 2, selectionEnd: 2 })
      await expect(replace).toBeDisabled()
      await wire.send('Input.insertText', { text: '已约稿' })
      await expect(field).toHaveValue('已约稿')
    }
    for (const [width, height] of [[1280, 850], [320, 640]]) {
      for (const tab of [page, peer]) await tab.setViewportSize({ width, height })
      await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
      await page.goto('/home')
      const id = await createDocument(page)
      await append(page, '书店｜待确认')
      for (const line of ['花市｜待确认', '画室｜待确认']) {
        await page.keyboard.press('Enter')
        await page.keyboard.insertText(line)
      }
      await expect(saved(page)).toHaveText('所有修改已保存')
      await grantEditor(page, request, id, account.username)
      await peer.goto('/docs/' + id)
      await expect(saved(peer)).toHaveText('所有修改已保存')
      await editor(page).press('Control+f')
      await query.fill('待确认')
      await query.press('Enter')
      await find.getByRole('button', { name: '替换', exact: true }).press('Enter')
      await compose()
      await expect(find.getByRole('status')).toHaveText('2 / 3')
      await editor(peer).press('Control+Home')
      await peer.keyboard.insertText('新')
      await expect(editor(page)).toContainText('新书店')
      await expect(find.getByRole('status')).toHaveText('2 / 3')
      await editor(peer).locator('p').nth(1).click()
      await peer.keyboard.press('End')
      for (let i = 0; i < 3; i++) await peer.keyboard.press('Shift+ArrowLeft')
      await peer.keyboard.insertText('待校对')
      await expect(find.getByRole('status')).toHaveText('原文已变，请重选')
      await expect(field).toBeFocused()
      await expect(field).toHaveValue('已约稿')
      await expect(replace).toBeDisabled()
      await compose()
      await expect(replace).toBeDisabled()
      await expect(editor(page).locator('p')).toHaveText(['新书店｜待确认', '花市｜待校对', '画室｜待确认'])
      await find.getByRole('button', { name: '下一处' }).press('Enter')
      await expect(find.getByRole('status')).toHaveText('2 / 2')
      await replace.press('Enter')
      const result = ['新书店｜待确认', '花市｜待校对', '画室｜已约稿']
      await expect(editor(peer).locator('p')).toHaveText(result)
      await page.reload()
      await expect(editor(page).locator('p')).toHaveText(result)
      await expect(editor(page)).toHaveAttribute('contenteditable', 'true')

      await editor(page).locator('p').nth(1).click()
      await page.keyboard.press('End')
      for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowLeft')
      await page.keyboard.press('Control+f')
      await expect(query).toHaveValue('待校对')
      await editor(peer).locator('p').nth(1).click()
      await peer.keyboard.press('End')
      for (let i = 0; i < 3; i++) await peer.keyboard.press('Shift+ArrowLeft')
      await peer.keyboard.press('Backspace')
      await expect(find.getByRole('status')).toHaveText('没有匹配的文字')
      await query.press('Escape')
      await expect(editor(page)).toBeFocused()
      expect(await page.evaluate(() => window.getSelection().isCollapsed)).toBe(true)
      await page.keyboard.insertText('新')
      await expect(editor(peer).locator('p')).toHaveText([result[0], '花市｜新', result[2]])
    }
  } finally { await otherBrowser.close() }
})

test('replace all requires a fresh review after an edit with the same match count', async ({ page, browser, request }, testInfo) => {
  await login(page, await createAccount(request))
  const peerAccount = await createAccount(request)
  const peerContext = await browser.newContext({ baseURL: new URL(page.url()).origin })
  try {
    const peer = await peerContext.newPage()
    await login(peer, peerAccount)
    const find = page.getByRole('region', { name: '文档内查找与替换' })
    const query = find.getByRole('textbox', { name: '查找本文文字' })
    const replace = find.getByRole('button', { name: '全部替换', exact: true })
    const review = page.getByRole('dialog', { name: '确认全部替换' })
    const cancel = review.getByRole('button', { name: /^取\s*消$/ })
    const confirm = review.getByRole('button', { name: '确认替换' })

    for (const [width, height] of [[1280, 850], [320, 480]]) {
      await page.setViewportSize({ width, height })
      await page.goto('/home')
      const id = await createDocument(page)
      await append(page, '场地待核对，物料待核对。')
      await grantEditor(page, request, id, peerAccount.username)
      await peer.goto(`/docs/${id}`)
      await expect(saved(peer)).toHaveText('所有修改已保存')
      await page.getByRole('button', { name: '文档内查找' }).press('Enter')
      await query.fill('待核对')
      await find.getByRole('button', { name: '替换', exact: true }).press('Enter')
      await find.getByRole('textbox', { name: '替换为' }).fill('已核对')
      await replace.press('Enter')
      await expect(review).toContainText('共 2 处匹配')
      await expect(review).toContainText('已核对')
      await expect(cancel).toBeFocused()
      await expect(confirm).toBeInViewport({ ratio: 1 })
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
      await page.keyboard.press('Control+f')
      await page.keyboard.press('Control+p')
      await expect(page.getByRole('dialog')).toHaveCount(1)
      await expect(cancel).toBeFocused()
      if (width === 320) {
        await page.context().setOffline(true)
        try {
          await expect(review.getByRole('alert')).toContainText('暂时无法替换')
          await expect(confirm).toBeDisabled()
        } finally {
          await page.context().setOffline(false)
        }
        await expect(confirm).toBeEnabled()
      }

      await append(peer, ' 新备注')
      await expect(editor(page)).toContainText('新备注')
      await expect(review.getByRole('alert')).toContainText('正文或查找条件已变化')
      await expect(confirm).toBeDisabled()
      await expect(editor(page)).toHaveText('场地待核对，物料待核对。 新备注')
      if (width === 320) await page.screenshot({ path: testInfo.outputPath('replace-review-stale-320.png'), animations: 'disabled' })
      await page.keyboard.press('Escape')
      await expect(review).toBeHidden()
      await expect(query).toBeFocused()
      await expect(find.locator('.document-find-count')).toContainText('/ 2')

      await replace.press('Enter')
      await confirm.press('Enter')
      await expect(review).toBeHidden()
      await expect(query).toBeFocused()
      await expect(editor(peer)).toHaveText('场地已核对，物料已核对。 新备注')
      await expect(saved(page)).toHaveText('所有修改已保存')
      await expect(find.getByText('没有匹配的文字')).toBeVisible()
      await query.press('Escape')
      await editor(page).press('Control+z')
      await expect(editor(peer)).toHaveText('场地待核对，物料待核对。 新备注')
      await expect(saved(page)).toHaveText('所有修改已保存')
    }
  } finally {
    await peerContext.close()
  }
})

test('a shared chapter opens after login and permission checks and handles an old title', async ({ page, browser, request }, testInfo) => {
  await login(page, await createAccount(request))
  const guest = await createAccount(request)
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const headers = { Authorization: `Bearer ${token}` }
  const chapter = '活动收尾'
  const ops = [{ insert: '活动目标' }, { insert: '\n', attributes: { header: 1 } },
    { insert: '开场资料', attributes: { link: 'https://example.invalid/opening' } }, { insert: '\n' },
    { insert: '请确认签到、场地安排及资料交接。\n'.repeat(40) },
    { insert: chapter }, { insert: '\n', attributes: { header: 2 } },
    { insert: '收尾清单', attributes: { link: 'https://example.invalid/closing' } }, { insert: '\n' },
    { insert: '请在离场前核对资料。\n'.repeat(30) }]
  const response = await request.post(`${backend}/api/doc/import`, {
    headers: { ...headers, 'Idempotency-Key': randomUUID() },
    multipart: { file: { name: '章节分享.copage.json', mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ format: 'copage', version: 1, title: '活动手册', content: { ops } })) } },
  })
  const imported = await response.json()
  expect(imported.code).toBe(0)
  const id = imported.data.id
  await page.goto(`/docs/${id}`)
  await expect(saved(page)).toHaveText('所有修改已保存')
  await page.getByRole('button', { name: '分享链接' }).press('Enter')
  const share = page.getByRole('dialog', { name: '分享文档链接' })
  const scope = share.getByLabel('分享范围')
  const field = share.getByRole('textbox', { name: '文档分享链接' })
  await expect(scope).toHaveValue('')
  await expect(field).toHaveValue(new RegExp(`/docs/${id}$`))
  await scope.selectOption({ label: chapter })
  await expect(field).toHaveValue(new RegExp(`/docs/${id}#section=[a-f0-9]{32}$`))
  const address = await field.inputValue()
  expect(address).not.toContain(encodeURIComponent(chapter))
  const collaborators = page.getByRole('dialog', { name: /^协作者管理/ })
  for (const [width, height] of [[1280, 850], [320, 480]]) {
    await page.setViewportSize({ width, height })
    let release
    if (width === 320) {
      const pending = new Promise(resolve => { release = resolve })
      await page.route(`**/api/doc/${id}/collaborators`, async route => {
        await pending
        await route.fulfill({ status: 503, json: { code: 503, message: '协作者名单暂时无法加载' } })
      }, { times: 1 })
    }
    try {
      await share.getByRole('button', { name: '设置协作者权限' }).press('Enter')
      await expect(collaborators).toBeVisible()
      await expect(share).toBeHidden()
      await expect(page.getByRole('dialog')).toHaveCount(1)
      if (release) await expect(collaborators.getByRole('status')).toHaveText('正在读取协作者名单…')
      else await expect(collaborators.getByText('尚未添加协作者')).toBeVisible()
    } finally {
      release?.()
    }
    if (width === 320) await expect(collaborators.getByRole('alert')).toContainText('协作者名单暂时无法加载')
    await collaborators.getByRole('button', { name: '返回分享' }).press('Enter')
    await expect(page.getByRole('dialog')).toHaveCount(1)
    await expect(share.getByRole('button', { name: '复制链接' })).toBeFocused()
    await expect(scope).toHaveValue(chapter)
    await expect(field).toHaveValue(address)
  }
  await expect(share.getByRole('button', { name: /^关\s*闭$/ })).toBeInViewport({ ratio: 1 })

  await page.evaluate(() => Object.defineProperty(navigator.clipboard, 'writeText', {
    value: () => Promise.reject(new Error('Controlled clipboard failure')),
  }))
  await share.getByRole('button', { name: '复制链接' }).press('Enter')
  await expect(share.getByRole('status')).toHaveText('无法自动复制。可从上方链接框手动复制。')
  await expect(field).toBeFocused()
  expect(await field.evaluate(input => input.value.slice(input.selectionStart, input.selectionEnd))).toBe(address)

  const receiver = await browser.newContext({ viewport: { width: 320, height: 640 }, reducedMotion: 'reduce' })
  try {
    const guestPage = await receiver.newPage()
    let syncHold = { arrived: Promise.withResolvers(), release: Promise.withResolvers() }
    await guestPage.routeWebSocket('**/ws/collab', socket => {
      const server = socket.connectToServer()
      server.onMessage(async frame => {
        if (syncHold && JSON.parse(frame).type === 'sync') {
          const hold = syncHold
          hold.arrived.resolve()
          await hold.release.promise
        }
        socket.send(frame)
      })
    })
    await guestPage.goto(address)
    await guestPage.getByLabel('用户名').fill(guest.username)
    await guestPage.getByLabel('密码', { exact: true }).fill(guest.password)
    await guestPage.getByRole('button', { name: /^登\s*录$/ }).click()
    await expect(guestPage).toHaveURL(address)
    await expect(guestPage.getByRole('heading', { name: '当前账号没有访问权限' })).toBeVisible()
    await expect(guestPage.getByRole('heading', { name: chapter, exact: true })).toHaveCount(0)
    const granted = await request.post(`${backend}/api/doc/${id}/collaborators`, { headers, data: { username: guest.username, permission: 1 } })
    expect((await granted.json()).code).toBe(0)
    let release
    const delayed = new Promise(resolve => { release = resolve })
    await guestPage.route(url => url.pathname === `/api/doc/${id}`, async route => {
      await delayed
      await route.continue()
    }, { times: 1 })
    try {
      await guestPage.getByRole('button', { name: '重试加载' }).press('Enter')
      await expect(guestPage.getByText('正在读取正文…')).toBeVisible()
      await expect(guestPage.getByText('找不到原章节，已打开文档')).toHaveCount(0)
    } finally {
      release()
    }
    for (const width of [320, 1280]) {
      await guestPage.setViewportSize({ width, height: width === 320 ? 640 : 850 })
      if (width === 1280) {
        syncHold = { arrived: Promise.withResolvers(), release: Promise.withResolvers() }
        await guestPage.reload()
      }
      const heading = guestPage.getByRole('heading', { name: chapter, exact: true })
      const checklist = guestPage.getByRole('link', { name: '收尾清单' })
      const hold = syncHold
      try {
        await hold.arrived.promise
        await expect(heading).toBeInViewport({ ratio: 1 })
        await expect(heading).toBeFocused()
        await expect(editor(guestPage)).toHaveAttribute('aria-readonly', 'true')
        await guestPage.screenshot({ path: testInfo.outputPath(`shared-chapter-before-sync-${width}.png`) })
        await guestPage.keyboard.press('Tab')
        await expect(checklist).toBeFocused()
        await expect(checklist).toBeInViewport({ ratio: 1 })
      } finally {
        syncHold = null
        hold.release.resolve()
      }
      await expect(saved(guestPage)).toHaveText('只读 · 内容已同步')
      await expect(heading).toBeInViewport({ ratio: 1 })
      await expect(editor(guestPage)).toHaveAttribute('aria-readonly', 'true')
      await expect(checklist).toBeFocused()
      await expect(checklist).toBeInViewport({ ratio: 1 })
      await expect(checklist).toHaveCSS('outline-width', '2px')
      await expect(checklist).toHaveCSS('outline-style', 'solid')
      await expect(heading).not.toHaveAttribute('tabindex', '-1')
      await guestPage.screenshot({ path: testInfo.outputPath(`shared-chapter-next-${width}.png`) })
      const more = guestPage.getByRole('button', { name: '更多文档操作' })
      const readingPosition = await guestPage.evaluate(() => window.scrollY)
      await more.press('Enter')
      await guestPage.getByRole('menuitem', { name: '文档目录' }).press('Enter')
      const current = guestPage.getByRole('dialog', { name: '文档目录' }).getByRole('button', { name: chapter, exact: true })
      await expect(current).toHaveAttribute('aria-current', 'location')
      await expect(current).toBeFocused()
      await guestPage.keyboard.press('Escape')
      await expect(more).toBeFocused()
      expect(await guestPage.evaluate(() => window.scrollY)).toBe(readingPosition)

      const heldRead = Promise.withResolvers()
      await guestPage.route(url => url.pathname === `/api/doc/${id}`, async route => {
        await heldRead.promise
        await route.continue()
      }, { times: 1 })
      const titleControl = guestPage.locator('.editor-title-reveal')
      const openingHeading = guestPage.getByRole('heading', { name: '活动目标', exact: true })
      const readerSync = { arrived: Promise.withResolvers(), release: Promise.withResolvers() }
      syncHold = readerSync
      try {
        await guestPage.reload()
        await expect(guestPage.getByText('正在读取正文…')).toBeVisible()
        await guestPage.getByRole('button', { name: '返回文档列表' }).press('Tab')
        await expect(titleControl).toBeFocused()
        heldRead.resolve()
        await readerSync.arrived.promise
        await expect(guestPage.getByText(`已定位到章节：${chapter}`)).toHaveCount(1)
        await expect(heading).toBeInViewport({ ratio: 1 })
        await expect(titleControl).toBeFocused()
        await guestPage.mouse.move(width / 2, 300)
        await guestPage.mouse.wheel(0, -(await guestPage.evaluate(() => window.scrollY)))
        await expect(openingHeading).toBeInViewport({ ratio: 1 })
      } finally {
        heldRead.resolve()
        syncHold = null
        readerSync.release.resolve()
      }
      await expect(saved(guestPage)).toHaveText('只读 · 内容已同步')
      await expect(openingHeading).toBeInViewport({ ratio: 1 })
      await expect(titleControl).toBeFocused()
    }

    await page.keyboard.press('Escape')
    await page.getByRole('heading', { name: chapter, exact: true }).click()
    await page.keyboard.press('Home')
    await page.keyboard.press('Shift+End')
    await page.keyboard.insertText('成果交接')
    await expect(page.getByRole('heading', { name: '成果交接', exact: true })).toBeVisible()
    await expect(saved(page)).toHaveText('所有修改已保存')
    const staleSync = { arrived: Promise.withResolvers(), release: Promise.withResolvers() }
    syncHold = staleSync
    const missing = guestPage.getByText('找不到原章节，已打开文档')
    try {
      await guestPage.reload()
      await staleSync.arrived.promise
      await expect(guestPage.getByRole('heading', { name: '成果交接', exact: true })).toBeVisible()
      await expect(missing).toHaveCount(0)
    } finally {
      syncHold = null
      staleSync.release.resolve()
    }
    await expect(missing).toBeVisible()
    await expect(guestPage.getByRole('heading', { name: '活动目标', exact: true })).toBeInViewport()
  } finally {
    await receiver.close()
  }
})

test('a live chapter change clears the share address and offers current headings', async ({ page, browser, request }) => {
  await login(page, await createAccount(request))
  const peerAccount = await createAccount(request)
  const peerContext = await browser.newContext({ baseURL: new URL(page.url()).origin })
  try {
    const peer = await peerContext.newPage()
    await login(peer, peerAccount)
    const token = await page.evaluate(() => localStorage.getItem('collab-token'))
    const chapter = '场地收尾'
    const replacement = '材料交接'
    const firstChapter = '活动安排'
    const ops = [{ insert: firstChapter }, { insert: '\n', attributes: { header: 1 } },
      { insert: '核对事项。\n'.repeat(18) }, { insert: chapter }, { insert: '\n', attributes: { header: 2 } },
      { insert: '离场前清点材料。\n' }]
    const share = page.getByRole('dialog', { name: '分享文档链接' })
    const scope = share.getByLabel('分享范围')
    const field = share.getByRole('textbox', { name: '文档分享链接' })
    const copy = share.getByRole('button', { name: '复制链接' })
    const changed = share.getByRole('alert').filter({ hasText: '所选章节已变更' })

    async function changePeerHeading(text) {
      await editor(peer).locator('h2').click()
      await peer.keyboard.press('Home')
      await peer.keyboard.press('Shift+End')
      if (text) await peer.keyboard.insertText(text)
      else await peer.keyboard.press('Backspace')
      await expect(saved(peer)).toHaveText('所有修改已保存')
    }

    for (const [width, height] of [[1280, 850], [320, 480]]) {
      await page.setViewportSize({ width, height })
      const response = await request.post(`${backend}/api/doc/import`, {
        headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() },
        multipart: { file: { name: '阅读节.copage.json', mimeType: 'application/json',
          buffer: Buffer.from(JSON.stringify({ format: 'copage', version: 1, title: '活动手册', content: { ops } })) } },
      })
      const imported = await response.json()
      expect(imported.code).toBe(0)
      const id = imported.data.id
      await grantEditor(page, request, id, peerAccount.username)
      await page.goto(`/docs/${id}`)
      await peer.goto(`/docs/${id}`)
      await expect(saved(page)).toHaveText('所有修改已保存')
      await expect(saved(peer)).toHaveText('所有修改已保存')
      await page.getByRole('button', { name: '分享链接' }).press('Enter')
      await scope.selectOption({ label: chapter })
      await expect(field).toHaveValue(/#section=[a-f0-9]{32}$/)
      const original = await field.inputValue()
      await share.getByRole('button', { name: '设置协作者权限' }).press('Enter')
      await changePeerHeading(replacement)
      await expect(editor(page).locator('h2')).toHaveText(replacement)
      await page.getByRole('button', { name: '返回分享' }).press('Enter')
      await expect(changed).toBeVisible()
      await expect(field).toHaveCount(0)
      await expect(copy).toBeDisabled()
      await expect(scope).toBeFocused()
      await expect(scope).toHaveAccessibleDescription(/所选章节已变更/)

      await scope.selectOption({ label: replacement })
      await expect(field).toHaveValue(/#section=[a-f0-9]{32}$/)
      expect(await field.inputValue()).not.toBe(original)
      await field.focus()
      await changePeerHeading(width === 1280 ? '' : firstChapter)
      await expect(changed).toBeVisible()
      await expect(field).toHaveCount(0)
      await expect(copy).toBeDisabled()
      await expect(scope).toBeFocused()
      if (width === 320) await expect(scope.locator('option').filter({ hasText: firstChapter })).toHaveCount(0)
      await scope.selectOption('')
      await expect(changed).toHaveCount(0)
      await expect(field).toHaveValue(new RegExp(`/docs/${id}$`))
      await expect(copy).toBeEnabled()
    }
  } finally {
    await peerContext.close()
  }
})

test('Space opens paragraph styles and applies them once without replacing selected writing', async ({ page, request }) => {
  await login(page, await createAccount(request))
  await createDocument(page)
  const writing = editor(page)
  const picker = page.getByRole('button', { name: '段落样式' })
  const text = '河岸的书店'
  await append(page, text)
  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    if (width === 320) await page.locator('.editor-format-toggle').click()
    await writing.click()
    await page.keyboard.press('End')
    await page.keyboard.press('Shift+Home')
    await picker.press('Space')
    await expect(picker).toHaveAttribute('aria-expanded', 'true')
    await page.keyboard.press('Space')
    await expect(picker).toHaveAttribute('aria-expanded', 'false')
    for (const [name, tag] of [['一级标题', 'h1'], ['二级标题', 'h2'], ['正文', 'p']]) {
      await picker.focus()
      const position = await page.evaluate(() => window.scrollY)
      await page.keyboard.press('Space')
      await expect(picker).toHaveAttribute('aria-expanded', 'true')
      const option = page.getByRole('button', { name, exact: true })
      await page.keyboard.press('Tab')
      if (tag !== 'h1') await page.keyboard.press('Tab')
      if (tag === 'p') await page.keyboard.press('Tab')
      await expect(option).toBeFocused()
      expect(await page.evaluate(() => window.scrollY)).toBe(position)
      await page.keyboard.down('Space')
      await page.keyboard.down('Space')
      await expect(option).toBeFocused()
      await page.keyboard.up('Space')
      await expect(picker).toHaveAttribute('aria-expanded', 'false')
      await expect(writing).toBeFocused()
      await expect(writing.locator(tag)).toHaveText(text)
      expect(await page.evaluate(() => String(window.getSelection()))).toBe(text)
      await expect(saved(page)).toHaveText('所有修改已保存')
    }
  }
  await page.keyboard.press('End')
  await page.keyboard.press('Space')
  await page.keyboard.type('A')
  await expect(writing).toHaveText(text + ' A')
  await expect(saved(page)).toHaveText('所有修改已保存')
  await page.reload()
  await expect(writing.locator('p')).toHaveText(text + ' A')
})

test('Escape closes narrow format tools without losing the selected writing', async ({ page, request }) => {
  await page.setViewportSize({ width: 320, height: 480 })
  await login(page, await createAccount(request))
  await createDocument(page)
  const writing = editor(page)
  const body = Array.from({ length: 30 }, (_, index) =>
    `${index + 1} 筹备记录：规划版面、复核资料与校稿。`).join('\n')
  await writing.click()
  await page.keyboard.insertText(body)
  await expect(saved(page)).toHaveText('所有修改已保存')
  const end = writing.locator('p').filter({ hasText: /^27 / })
  await end.click()
  await page.keyboard.press('End')
  await page.keyboard.press('Shift+Home')
  const selection = await page.evaluate(() => String(window.getSelection()))
  expect(selection).toContain('校稿')

  const open = page.getByRole('button', { name: '格式工具', exact: true })
  const close = page.getByRole('button', { name: '收起格式工具', exact: true })
  const tools = page.locator('#editor-format-toolbar')
  const bold = page.getByRole('button', { name: '粗体' })
  await open.press('Enter')
  await expect(close).toBeVisible()
  await bold.press('Enter')
  const formatted = end.locator('strong')
  await expect(formatted).toHaveText(selection)
  await expect(writing).toBeFocused()
  await writing.dispatchEvent('keydown', { key: 'Escape', isComposing: true })
  await expect(close).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(writing).toBeFocused()
  await expect(tools).toBeHidden()
  await expect(formatted).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => String(window.getSelection()))).toBe(selection)
  await expect(saved(page)).toHaveText('所有修改已保存')

  await open.press('Enter')
  const paragraph = page.getByRole('button', { name: '段落样式' })
  await paragraph.press('Enter')
  await expect(paragraph).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Escape')
  await expect(paragraph).toHaveAttribute('aria-expanded', 'false')
  await expect(paragraph).toBeFocused()
  await expect(tools).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(open).toBeFocused()
  await expect(tools).toBeHidden()

  await open.press('Enter')
  await page.setViewportSize({ width: 1280, height: 850 })
  await expect(close).toBeHidden()
  await bold.press('Escape')
  await expect(tools).toBeVisible()
  await page.setViewportSize({ width: 320, height: 480 })
  await expect(close).toBeVisible()
})

test('backward tabbing keeps document actions below the workspace header', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  for (let index = 1; index <= 15; index++) {
    const reply = await request.post(backend + '/api/doc', {
      headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() },
      data: { title: '书店走访 · 第 ' + index + ' 稿' },
    })
    expect((await reply.json()).code).toBe(0)
  }
  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    for (const path of ['/docs', '/home']) {
      await page.goto(path)
      const links = page.locator('main a[data-document-id]')
      await expect(links).toHaveCount(path === '/docs' ? 15 : 6)
      await links.last().scrollIntoViewIfNeeded()
      await links.last().focus()
      const first = path === '/docs' ? links.first() : page.getByRole('button', { name: '新建文档', exact: true })
      for (let step = 0; step < 35; step++) {
        await page.keyboard.press('Shift+Tab')
        const bounds = await page.evaluate(() => {
          const target = document.activeElement
          const rect = target.getBoundingClientRect()
          const header = document.querySelector('.workspace-header').getBoundingClientRect()
          return { label: target.getAttribute('aria-label') || target.innerText, gap: rect.top - header.bottom }
        })
        expect(bounds.gap, bounds.label).toBeGreaterThanOrEqual(0)
        if (await first.evaluate(el => el === document.activeElement)) break
      }
      await expect(first).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(page.locator('main :focus')).toBeInViewport({ ratio: 1 })
    }
  }
})

test('returning from the editor reveals and focuses the same entry in a long document list', async ({ page, request }) => {
  await page.setViewportSize({ width: 320, height: 850 })
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  for (let index = 1; index <= 14; index += 1) {
    const reply = await request.post(`${backend}/api/doc`, {
      headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() },
      data: { title: 'Return fixture ' + index },
    })
    expect((await reply.json()).code).toBe(0)
  }

  await page.goto('/docs?scope=owned')
  const entry = page.getByRole('link', { name: 'Return fixture 1', exact: true })
  await entry.scrollIntoViewIfNeeded()
  await entry.press('Enter')
  await expect(saved(page)).toHaveText('所有修改已保存')
  await page.getByRole('button', { name: '返回文档列表' }).press('Enter')
  await expect(page).toHaveURL(/\/docs\?scope=owned$/)
  await expect(entry).toBeFocused()
  await expect(entry).toBeInViewport({ ratio: 1 })
  const more = page.getByRole('button', { name: '更多操作：Return fixture 1', exact: true })
  const titleBounds = await entry.boundingBox()
  const actionBounds = await more.boundingBox()
  expect(Math.abs(actionBounds.y - titleBounds.y)).toBeLessThanOrEqual(1)
  expect(actionBounds.x).toBeGreaterThanOrEqual(titleBounds.x + titleBounds.width)
  expect(actionBounds.width).toBeGreaterThanOrEqual(44)
  expect(actionBounds.height).toBeGreaterThanOrEqual(44)
  await expect(more).toBeInViewport({ ratio: 1 })
  await page.keyboard.press('Tab')
  await expect(more).toBeFocused()

  await test.step('explicit workbench links reveal the heading and creation actions', async () => {
    const home = page.getByRole('link', { name: '工作台', exact: true })
    const brand = page.getByRole('link', { name: 'CoPage 工作台' })
    const heading = page.getByRole('heading', { name: '工作台', exact: true })
    for (const [width, height] of [[1280, 850], [320, 640]]) {
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
      await entry.scrollIntoViewIfNeeded()
      expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
      await home.click()
      await expect(heading).toBeFocused()
      await expect(page.locator('.cp-recent-link').first()).toBeVisible()
      expect(await page.evaluate(() => window.scrollY)).toBe(0)
      await expect(page.getByRole('button', { name: '新建文档', exact: true })).toBeInViewport({ ratio: 1 })
      await expect(page.getByRole('link', { name: '从模板开始' })).toBeInViewport({ ratio: 1 })
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
      await brand.press('Enter')
      await expect(heading).toBeFocused()
      expect(await page.evaluate(() => window.scrollY)).toBe(0)
      await page.getByRole('link', { name: '我的文档', exact: true }).press('Enter')
      await expect(entry).toBeVisible()
    }
  })
})

test('clearing a document title filter keeps the keyboard ready for another search', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const name = '十二月选题会纪要'
  const nextTitle = '海报交接清单'
  for (const title of [nextTitle, name]) {
    const response = await request.post(`${backend}/api/doc`, {
      headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() }, data: { title },
    })
    expect(response.ok()).toBe(true)
    expect((await response.json()).code).toBe(0)
  }
  const list = page.getByRole('region', { name: '文档列表' })
  const filter = page.getByRole('textbox', { name: '按文档标题筛选' })
  const clear = page.getByRole('button', { name: '清除筛选' })
  const documentLink = list.getByRole('link', { name })
  const unfilteredRequest = url => url.pathname === '/api/doc/list' && url.searchParams.get('keyword') === ''

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.goto('/docs?scope=owned&keyword=' + encodeURIComponent('招募安排'))
    await expect(list.getByText('没有匹配的标题，试试其他关键词')).toBeVisible()
    const held = Promise.withResolvers()
    await page.route(unfilteredRequest, async route => {
      await held.promise
      await route.continue()
    }, { times: 1 })
    try {
      await clear.press('Enter')
      await expect(list).toHaveAttribute('aria-busy', 'true')
      await expect(filter).toBeFocused()
      await expect(filter).toHaveValue('')
      await expect(filter).toBeInViewport({ ratio: 1 })
      await expect(page).toHaveURL(/\/docs\?scope=owned$/)
      await expect(documentLink).toHaveCount(0)
    } finally {
      held.resolve()
    }
    await expect(documentLink).toBeVisible()
    await expect(filter).toBeFocused()
    await expect(page.getByRole('radio', { name: '我创建' })).toBeChecked()
    await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
    await page.keyboard.insertText('选题会')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(url => url.searchParams.get('keyword') === '选题会')
    await expect(documentLink).toBeVisible()

    await filter.fill('海报交接')
    await expect(page.getByRole('status').filter({ hasText: '输入尚未提交' })).toBeVisible()
    await documentLink.press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')
    await page.getByRole('button', { name: '返回文档列表' }).press('Enter')
    await expect(documentLink).toBeFocused()
    await expect(filter).toHaveValue('海报交接')
    await expect(page).toHaveURL(url => url.searchParams.get('keyword') === '选题会')
    await filter.press('Enter')
    await expect(list.getByRole('link', { name: nextTitle })).toBeVisible()
    await expect(documentLink).toHaveCount(0)
    await expect(page.getByRole('status').filter({ hasText: '输入尚未提交' })).toHaveCount(0)

    await filter.fill('选题会')
    await filter.press('Enter')
    await expect(documentLink).toBeVisible()
    await filter.fill('')
    await documentLink.press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')
    await page.goBack()
    await expect(documentLink).toBeFocused()
    await expect(filter).toHaveValue('')
    await expect(page).toHaveURL(url => url.searchParams.get('keyword') === '选题会')

    await page.route(unfilteredRequest, route => route.fulfill({ status: 503,
      json: { code: 503, message: '文档列表暂时无法加载' } }), { times: 1 })
    await clear.press('Enter')
    await expect(list.getByRole('alert')).toBeVisible()
    await expect(filter).toBeFocused()
    await expect(filter).toHaveValue('')
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: /^筛\s*选$/ })).toBeFocused()
    await page.keyboard.press('Tab')
    const retry = list.getByRole('button', { name: '重试文档列表' })
    await expect(retry).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(documentLink).toBeVisible()
    await expect(list).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(documentLink).toBeFocused()
  }
})

test('document library pagination keeps keyboard access to the filtered results', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const keyword = '阅读节策划'
  for (let index = 1; index <= 22; index += 1) {
    const response = await request.post(`${backend}/api/doc`, {
      headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() },
      data: { title: keyword + ' ' + String(index).padStart(2, '0') },
    })
    expect(response.ok()).toBe(true)
    expect((await response.json()).code).toBe(0)
  }
  const path = '/docs?scope=owned&keyword=' + encodeURIComponent(keyword)
  const list = page.getByRole('region', { name: '文档列表' })
  const documents = list.getByRole('link')
  const next = list.locator('li[title="下一页"]')
  const filter = page.getByRole('textbox', { name: '按文档标题筛选' })
  const onPage = (url, pageNumber) => url.pathname === '/api/doc/list' && url.searchParams.get('page') === pageNumber

  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 760 })
    await page.goto(path)
    await expect(documents).toHaveCount(20)
    let release
    const hold = new Promise(resolve => { release = resolve })
    await page.route(url => onPage(url, '2'), async route => {
      await hold
      await route.fulfill({ status: 503, json: { code: 503, message: '文档列表暂时无法加载' } })
    }, { times: 1 })
    try {
      await next.press('Enter')
      await expect(list).toBeFocused()
      await expect(list).toHaveAttribute('aria-busy', 'true')
      await expect(documents).toHaveCount(0)
    } finally {
      release()
    }
    await expect(list.getByRole('alert')).toBeVisible()
    await page.keyboard.press('Tab')
    const retry = list.getByRole('button', { name: '重试文档列表' })
    await expect(retry).toBeFocused()
    await retry.press('Enter')
    await expect(documents).toHaveCount(2)
    await expect(list).toBeFocused()
    await page.keyboard.press('Tab')
    const name = await documents.first().innerText()
    const first = list.getByRole('link', { name, exact: true })
    await expect(first).toBeFocused()
    await expect(first).toBeInViewport({ ratio: 1 })
    await first.press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')
    await page.getByRole('button', { name: '返回文档列表' }).press('Enter')
    await expect(page).toHaveURL(url => url.searchParams.get('scope') === 'owned' &&
      url.searchParams.get('keyword') === keyword && url.searchParams.get('page') === '2')
    await expect(first).toBeFocused()

    const secondName = await documents.nth(1).innerText()
    const second = list.getByRole('link', { name: secondName, exact: true })
    for (const moveFocus of [false, true]) {
      await second.press('Enter')
      await expect(saved(page)).toHaveText('所有修改已保存')
      let resume
      const paused = new Promise(resolve => { resume = resolve })
      await page.route(url => onPage(url, '2'), async route => {
        await paused
        await route.continue()
      }, { times: 1 })
      try {
        await page.goBack()
        await expect(list).toHaveAttribute('aria-busy', 'true')
        await expect(second).toHaveCount(0)
        const heading = page.getByRole('heading', { name: '我的文档', exact: true })
        await expect(heading).toBeFocused()
        if (moveFocus) await filter.focus()
      } finally {
        resume()
      }
      await expect(second).toBeVisible()
      await expect(moveFocus ? filter : second).toBeFocused()
      if (!moveFocus) await expect(second).toBeInViewport({ ratio: 1 })
      await expect(page).toHaveURL(url => url.searchParams.get('scope') === 'owned' &&
        url.searchParams.get('keyword') === keyword && url.searchParams.get('page') === '2')
    }

    await page.goto('/home')
    let complete
    const clamp = new Promise(resolve => { complete = resolve })
    await page.route(url => onPage(url, '99'), async route => {
      await clamp
      await route.continue()
    }, { times: 1 })
    try {
      await page.goto(path + '&page=99')
      await expect(list).toHaveAttribute('aria-busy', 'true')
      await filter.focus()
    } finally {
      complete()
    }
    await expect(page).toHaveURL(url => url.searchParams.get('page') === '2')
    await expect(documents).toHaveCount(2)
    await expect(filter).toBeFocused()
    await page.goBack()
    await expect(page).toHaveURL(/\/home$/)
    await page.goForward()
    await expect(page).toHaveURL(url => url.searchParams.get('page') === '2')
    await filter.fill('未匹配的标题')
    await filter.press('Enter')
    await expect(list.getByText('没有匹配的标题，试试其他关键词')).toBeVisible()
    await expect(filter).toBeFocused()
  }
})

test('object retain is rejected on the wire without advancing document revision', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const docId = await createDocument(page)
  const wsUrl = backend.replace(/^http/, 'ws') + '/ws/collab'
  const rejection = await page.evaluate(({ url, id }) => new Promise((resolve, reject) => {
    const token = localStorage.getItem('collab-token')
    const socket = new WebSocket(url, ['copage.v1', `bearer.${token}`])
    const clientId = crypto.randomUUID()
    const timer = setTimeout(() => { socket.close(); reject(new Error('No collaboration reply')) }, 8000)
    socket.onopen = () => socket.send(JSON.stringify({ type: 'join', docId: id, clientId, lastRevision: 0, syncId: 'qa-object-retain' }))
    socket.onmessage = event => {
      const message = JSON.parse(event.data)
      if (message.type === 'sync') {
        socket.send(JSON.stringify({ type: 'op', docId: id, clientId, baseRevision: 0, opId: 'qa-object-retain',
          op: { ops: [{ retain: { image: { alt: 'example' } } }] } }))
      } else if (message.type === 'error' || message.type === 'ack') {
        clearTimeout(timer)
        socket.close()
        resolve({ type: message.type, code: message.code })
      }
    }
  }), { url: wsUrl, id: docId })
  expect(rejection).toEqual({ type: 'error', code: 400 })
  const current = await page.evaluate(async origin => {
    const token = localStorage.getItem('collab-token')
    const id = location.pathname.split('/').at(-1)
    const reply = await fetch(`${origin}/api/doc/${id}`, { headers: { Authorization: `Bearer ${token}` } })
    return (await reply.json()).data.revision
  }, backend)
  expect(current).toBe(0)
  await append(page, 'Valid edit')
})

test('two accounts converge and recover a draft after losing the connection', async ({ page, browser, context, request }) => {
  const owner = await createAccount(request)
  const member = await createAccount(request)
  let holdOperation = false, held = 0
  await page.routeWebSocket('**/ws/collab', downstream => {
    const upstream = downstream.connectToServer()
    downstream.onMessage(message => {
      if (holdOperation && typeof message === 'string' && JSON.parse(message).type === 'op') held++
      else upstream.send(message)
    })
  })
  await login(page, owner)
  const docId = await createDocument(page)
  await append(page, 'Owner draft ')
  await grantEditor(page, request, docId, member.username)
  const peerContext = await browser.newContext({ baseURL: new URL(page.url()).origin })
  const heldJoin = Promise.withResolvers()
  const firstJoin = Promise.withResolvers()
  const firstSync = Promise.withResolvers()
  const unchangedSync = Promise.withResolvers()
  try {
    const peer = await peerContext.newPage()
    await login(peer, member)
    await peer.routeWebSocket('**/ws/collab', downstream => {
      const upstream = downstream.connectToServer()
      downstream.onMessage(async frame => {
        const message = JSON.parse(frame)
        if (message.type === 'join') {
          firstJoin.resolve(message)
          await heldJoin.promise
        }
        upstream.send(frame)
      })
      upstream.onMessage(frame => {
        const message = JSON.parse(frame)
        if (message.type === 'sync') {
          firstSync.resolve(message)
          if (message.snapshotUnchanged === true) unchangedSync.resolve(message)
        }
        downstream.send(frame)
      })
    })
    await peer.goto(`/docs/${docId}`)
    await expect(editor(peer)).toHaveText('Owner draft')
    await expect(editor(peer)).toHaveAttribute('contenteditable', 'false')
    const join = await firstJoin.promise
    expect(join.reuseSnapshot).toBe(true)
    expect(join.lastRevision).toBeGreaterThan(0)
    await expect(peer.locator('.editor-save-state .ant-tag')).toHaveText('同步中')
    await append(page, 'Join edit ')
    heldJoin.resolve()
    const sync = await firstSync.promise
    expect(sync.revision).toBeGreaterThan(join.lastRevision)
    expect(sync.content.ops).toEqual([{ insert: 'Owner draft Join edit \n' }])
    await expect(editor(peer)).toHaveText('Owner draft Join edit')
    await expect(saved(peer)).toHaveText('所有修改已保存')
    await append(page, 'Owner edit ')
    await expect(editor(peer)).toHaveText('Owner draft Join edit Owner edit')
    await append(peer, 'Member edit ')
    await expect(editor(page)).toHaveText('Owner draft Join edit Owner edit Member edit')
    await peer.reload()
    await expect(editor(peer)).toHaveAttribute('contenteditable', 'true')
    await expect(editor(peer)).toHaveText('Owner draft Join edit Owner edit Member edit')
    const unchanged = await unchangedSync.promise
    expect(unchanged.content).toBeUndefined()

    holdOperation = true
    await append(page, 'Recovered edit', { acknowledge: false })
    await expect.poll(() => held).toBeGreaterThan(0)
    await context.setOffline(true)
    await expect(saved(page)).toHaveText('有修改尚未同步')
    await expect(page.locator('.editor-save-state .ant-tag')).toHaveText('已离线')
    await expect(page.locator('.editor-save-copy')).toHaveText('暂不可编辑 · 有修改尚未同步')
    await expect(editor(page)).toHaveAttribute('aria-readonly', 'true')
    page.on('dialog', dialog => dialog.accept())
    const closed = page.waitForEvent('close')
    await page.close({ runBeforeUnload: true })
    await closed
    await context.setOffline(false)

    const recovered = await context.newPage()
    await recovered.setViewportSize({ width: 320, height: 850 })
    const recoverySync = { arrived: Promise.withResolvers(), release: Promise.withResolvers() }
    await recovered.routeWebSocket('**/ws/collab', socket => {
      const server = socket.connectToServer()
      server.onMessage(async frame => {
        if (JSON.parse(frame).type === 'sync') {
          recoverySync.arrived.resolve()
          await recoverySync.release.promise
        }
        socket.send(frame)
      })
    })
    await recovered.goto('/home')
    const draftReminder = recovered.getByRole('region', { name: '本地草稿提醒' })
    const openDrafts = draftReminder.getByRole('button', { name: '查看本地草稿' })
    await expect(openDrafts).toBeInViewport({ ratio: 1 })
    await openDrafts.press('Enter')
    const localDrafts = recovered.getByRole('dialog', { name: '本地草稿' })
    await expect(localDrafts.getByRole('heading', { name: '未命名文档', exact: true })).toBeVisible()
    await expect(localDrafts.getByText(`文档 #${docId}`, { exact: false })).toBeVisible()
    await localDrafts.getByRole('button', { name: '继续处理此文档' }).press('Enter')
    const choice = recovered.getByRole('dialog', { name: '发现未确认的本地编辑' })
    await expect(choice).toBeVisible()
    const discard = choice.getByRole('button', { name: '丢弃本地草稿' })
    await discard.press('Enter')
    const confirmation = recovered.getByRole('dialog', { name: '丢弃这份本地草稿？' })
    await expect(confirmation.getByRole('button', { name: '保留草稿' })).toBeFocused()
    await recovered.keyboard.press('Escape')
    await expect(discard).toBeFocused()
    try {
      await choice.getByRole('button', { name: '恢复草稿并同步' }).click()
      await recoverySync.arrived.promise
      await expect(recovered.locator('.editor-save-state .ant-tag')).toHaveText('正在恢复编辑')
      await expect(saved(recovered)).toHaveText('有修改尚未同步')
    } finally {
      recoverySync.release.resolve()
    }
    await expect(saved(recovered)).toHaveText('所有修改已保存')
    const expected = 'Owner draft Join edit Owner edit Member edit Recovered edit'
    await expect(editor(recovered)).toHaveText(expected)
    await expect(editor(peer)).toHaveText(expected)
    await recovered.goto('/home')
    await expect(recovered.locator('.cp-workbench-tools').getByRole('button', { name: '查看本地草稿' })).toBeVisible()
    await expect(draftReminder).toBeHidden()
  } finally {
    heldJoin.resolve()
    await peerContext.close()
  }
})

for (const width of [1280, 320]) {
  test(`a workbench draft choice stays on the selected record of the same document at ${width}px`, async ({ page, context, request }) => {
    const account = await createAccount(request)
    await page.setViewportSize({ width, height: width === 320 ? 640 : 850 })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    await login(page, account)
    const id = await createDocument(page)
    await page.goto('/home')
    const prefix = `copage-draft:v1:${encodeURIComponent(account.username)}:${id}:`
    const records = () => page.evaluate(prefix => Object.keys(localStorage).filter(key => key.startsWith(prefix))
      .map(key => ({ key, raw: localStorage.getItem(key) }))
      .sort((a, b) => JSON.parse(a.raw).savedAt - JSON.parse(b.raw).savedAt), prefix)
    const tabs = [await context.newPage(), await context.newPage()]
    for (const tab of tabs) {
      await tab.routeWebSocket('**/ws/collab', route => {
        const upstream = route.connectToServer()
        route.onMessage(frame => { if (JSON.parse(frame).type !== 'op') upstream.send(frame) })
      })
      await tab.goto('/docs/' + id)
      await expect(saved(tab)).toHaveText('所有修改已保存')
    }
    const close = async tab => {
      tab.on('dialog', d => d.accept())
      const closed = tab.waitForEvent('close')
      await tab.close({ runBeforeUnload: true })
      await closed
    }
    const chosen = '街角书店采访提纲'
    await append(tabs[0], chosen, { acknowledge: false })
    await expect.poll(records).toHaveLength(1)
    await close(tabs[0])
    await append(tabs[1], '周末开店时间已确认', { acknowledge: false })
    await expect.poll(records).toHaveLength(2)
    const rows = page.locator('.cp-local-draft-record')
    const open = async () => {
      await page.goto('/home')
      await page.getByRole('region', { name: '本地草稿提醒' }).getByRole('button', { name: '查看本地草稿' }).press('Enter')
      await expect(rows).toHaveCount(2)
    }
    const resume = row => row.getByRole('button', { name: '继续处理此文档' }).press('Enter')
    const choice = page.getByRole('dialog', { name: '发现未确认的本地编辑' })
    await open()
    await resume(rows.first())
    await expect(page.getByText('打开文档时发现其他标签的本地草稿，本页未接管')).toBeVisible()
    await expect(saved(page)).toHaveText('所有修改已保存')
    await expect(choice).toHaveCount(0)
    await close(tabs[1])
    const [selected, other] = await records()
    // 本标签原本指向另一份草稿。打开所选项或放弃处理时都不能清理它。
    await page.evaluate(({ id, raw }) => sessionStorage.setItem('copage-tab-client:' + id, JSON.parse(raw).clientId),
      { id, raw: other.raw })
    await open()
    const read = async root => {
      const received = page.waitForEvent('download')
      await root.getByRole('button', { name: '下载富文本草稿' }).press('Enter')
      return JSON.parse(await readFile(await (await received).path(), 'utf8')).content.ops
    }
    const expected = await read(rows.last())
    expect(expected).toEqual([{ insert: chosen + '\n' }])
    await resume(rows.last())
    await expect(choice).toContainText('记录 2')
    expect(await read(choice)).toEqual(expected)
    expect(page.url()).not.toContain('copage-draft')
    expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain(chosen)
    expect(await records()).toEqual([selected, other])
    if (width === 320) {
      const changed = { key: selected.key, raw: JSON.stringify({ ...JSON.parse(selected.raw), savedAt: Date.now() }) }
      const write = record => page.evaluate(({ key, raw }) => localStorage.setItem(key, raw), record)
      await write(changed)
      const recover = choice.getByRole('button', { name: '恢复草稿并同步' })
      await recover.press('Enter')
      const stale = page.getByText(/这份本地草稿已变化/)
      await expect(stale).toBeInViewport({ ratio: 1 })
      await expect(recover).toBeFocused()
      await choice.getByRole('button', { name: '丢弃本地草稿' }).press('Enter')
      const confirmation = page.getByRole('dialog', { name: '丢弃这份本地草稿？' })
      await expect(confirmation).toContainText('记录 2')
      await confirmation.getByRole('button', { name: '确认丢弃' }).press('Enter')
      await expect(stale).toBeInViewport({ ratio: 1 })
      expect(await records()).toEqual([other, changed])
      await write(selected)
      await confirmation.getByRole('button', { name: '确认丢弃' }).press('Enter')
      await expect(saved(page)).toHaveText('所有修改已保存')
      await expect(editor(page)).toHaveText('')
    } else {
      await choice.getByRole('button', { name: '恢复草稿并同步' }).press('Enter')
      await expect(saved(page)).toHaveText('所有修改已保存')
      await expect(editor(page)).toHaveText(chosen)
    }
    await expect.poll(records).toEqual([other])
    await expect.poll(() => page.evaluate(() => history.state.usr?.draftSelection)).toBeUndefined()
  })
}

test('a workbench can download drafts offline and resume the same document when connected', async ({ page, browser, context, request }, testInfo) => {
  const account = await createAccount(request)
  const draftChunk = url => /\/AccountDraftsDrawer-[^/]+\.js$/.test(url.pathname)
  const requestedChunks = []
  const watchCleanWorkbench = entry => {
    if (draftChunk(new URL(entry.url()))) requestedChunks.push(entry.url())
  }
  page.on('request', watchCleanWorkbench)
  await login(page, account)
  await expect(page.getByText('新建一篇文档，或请同伴与你共享文档。')).toBeVisible()
  expect(requestedChunks).toHaveLength(0)
  page.off('request', watchCleanWorkbench)
  await page.route(draftChunk, route => route.fulfill({ status: 503, body: '' }))
  await page.getByRole('button', { name: '查看本地草稿' }).press('Enter')
  await expect(page.getByText('暂时无法打开草稿清单')).toBeVisible()
  const refreshPage = page.getByRole('button', { name: '刷新页面' })
  await expect(refreshPage).toBeFocused()
  await page.unroute(draftChunk)
  const reloaded = page.waitForEvent('domcontentloaded')
  await refreshPage.press('Enter')
  await reloaded
  await page.getByRole('button', { name: '查看本地草稿' }).press('Enter')
  await expect(page.getByText('当前账号未找到本地草稿记录')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog', { name: '本地草稿' })).toBeHidden()
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const drafts = []
  for (const title of ['志愿者排班表', '图书借还记录']) {
    const response = await request.post(`${backend}/api/doc`, {
      data: { title }, headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() },
    })
    const created = await response.json()
    expect(created.code).toBe(0)
    const id = created.data.id
    const tab = await context.newPage()
    const draftText = title + '的未同步修改'
    let held = false
    await tab.routeWebSocket('**/ws/collab', route => {
      const upstream = route.connectToServer()
      route.onMessage(frame => {
        if (JSON.parse(frame).type === 'op') held = true
        else upstream.send(frame)
      })
    })
    await tab.goto('/docs/' + id)
    await expect(editor(tab)).toHaveAttribute('contenteditable', 'true')
    await append(tab, draftText, { acknowledge: false })
    await expect.poll(() => held).toBe(true)
    const prefix = `copage-draft:v1:${encodeURIComponent(account.username)}:${id}:`
    await expect.poll(() => tab.evaluate(keyPrefix => Object.keys(localStorage).some(key => key.startsWith(keyPrefix)), prefix)).toBe(true)
    tab.on('dialog', dialog => dialog.accept())
    const closed = tab.waitForEvent('close')
    await tab.close({ runBeforeUnload: true })
    await closed
    drafts.push({ id, title, draftText })
  }
  await page.goto('/home')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const storageState = await context.storageState()
  const reminder = page.getByRole('region', { name: '本地草稿提醒' })
  const openDrafts = reminder.getByRole('button', { name: '查看本地草稿' })
  const drawer = page.getByRole('dialog', { name: '本地草稿' })
  const rowFor = title => drawer.locator('.cp-local-draft-record').filter({
    has: page.getByRole('heading', { name: title, exact: true }),
  })
  for (const [index, width] of [1280, 320].entries()) {
    const cold = await browser.newContext({ baseURL: process.env.COPAGE_E2E_FRONTEND_ORIGIN,
      viewport: { width, height: width === 320 ? 640 : 850 }, reducedMotion: 'reduce', storageState })
    try {
      const workbench = await cold.newPage()
      const editorRequests = []
      workbench.on('request', request => {
        if (/\/Editor-[^/]+\.js$/.test(new URL(request.url()).pathname)) editorRequests.push(request.url())
      })
      const warmed = workbench.waitForResponse(response => draftChunk(new URL(response.url())))
      await workbench.goto('/home')
      const loadedChunk = await warmed
      expect(loadedChunk.ok()).toBe(true)
      await loadedChunk.finished()
      const localReminder = workbench.getByRole('region', { name: '本地草稿提醒' })
      await expect(localReminder).toBeVisible()
      const localDrawer = workbench.getByRole('dialog', { name: '本地草稿' })
      await expect(localDrawer).toHaveCount(0)
      await cold.setOffline(true)
      await localReminder.getByRole('button', { name: '查看本地草稿' }).press('Enter')
      await expect(localDrawer).toBeVisible()
      await localDrawer.getByRole('button', { name: '刷新清单' }).press('Enter')
      const localRow = title => localDrawer.locator('.cp-local-draft-record').filter({
        has: workbench.getByRole('heading', { name: title, exact: true }),
      })
      for (const draft of drafts) {
        await expect(localRow(draft.title)).toContainText(`文档 #${draft.id}`)
        await expect(localRow(draft.title)).not.toContainText(draft.draftText)
      }
      const draft = drafts[index]
      const offlineHint = '当前离线。可以下载草稿副本，联网后可继续处理原文档。'
      const status = localDrawer.getByRole('status').filter({ hasText: offlineHint })
      const resume = localRow(draft.title).getByRole('button', { name: '继续处理此文档' })
      await expect(status).toBeVisible()
      await expect(resume).toBeDisabled()
      await expect(resume).toHaveAccessibleDescription(offlineHint)
      await resume.focus()
      await workbench.keyboard.press('Enter')
      await resume.click({ force: true })
      await expect(resume).toBeFocused()
      await expect(localRow(draft.title).getByRole('alert')).toBeInViewport({ ratio: 1 })
      await expect(localDrawer).toBeVisible()
      await expect(workbench).toHaveURL(/\/home$/)
      const pendingDownload = workbench.waitForEvent('download')
      const downloadButton = localRow(draft.title).getByRole('button', { name: '下载富文本草稿' })
      await downloadButton.press('Enter')
      const downloaded = JSON.parse(await readFile(await (await pendingDownload).path(), 'utf8'))
      expect(downloaded.title).toBe(draft.title)
      expect(downloaded.content.ops).toEqual([{ insert: draft.draftText + '\n' }])
      await expect(downloadButton).toBeFocused()
      await expect(downloadButton).toBeInViewport({ ratio: 1 })
      const success = localRow(draft.title).getByRole('status')
      await expect(success).toContainText('副本已生成')
      await expect(success).toBeInViewport({ ratio: 1 })
      const sibling = drafts[1 - index]
      await workbench.evaluate(prefix => {
        const key = Object.keys(localStorage).find(key => key.startsWith(prefix))
        localStorage.removeItem(key)
      }, `copage-draft:v1:${encodeURIComponent(account.username)}:${sibling.id}:`)
      const missing = localRow(sibling.title).getByRole('button', { name: '下载纯文本草稿' })
      await missing.press('Enter')
      await expect(success).toHaveCount(0)
      await expect(missing).toBeFocused()
      await expect(missing).toBeInViewport({ ratio: 1 })
      const warning = localRow(sibling.title).getByRole('alert')
      await expect(warning).toContainText('未找到这份本地记录')
      await expect(warning).toBeInViewport({ ratio: 1 })
      await localDrawer.getByRole('button', { name: '刷新清单' }).press('Enter')
      await expect(localRow(sibling.title)).toHaveCount(0)
      await expect(localDrawer.getByRole('alert')).toHaveCount(0)
      await resume.focus()
      await cold.setOffline(false)
      await expect(resume).toBeEnabled()
      await expect(resume).toBeFocused()
      await cold.setOffline(true)
      await expect(status).toBeVisible()
      await expect(resume).toBeDisabled()
      await expect(resume).toBeFocused()
      await workbench.keyboard.press('Enter')
      await expect(workbench).toHaveURL(/\/home$/)
      expect(editorRequests).toHaveLength(0)
      await workbench.screenshot({ path: testInfo.outputPath(`draft-resume-after-${width}.png`) })
      await cold.setOffline(false)
      await expect(resume).toBeEnabled()
      await expect(resume).toBeFocused()
      await workbench.keyboard.press('Enter')
      await expect(workbench).toHaveURL(new RegExp(`/docs/${draft.id}\\?`))
      await expect(workbench.getByRole('dialog', { name: '发现未确认的本地编辑' })).toBeVisible()
    } finally {
      await cold.close()
    }
  }

  for (const [index, draft] of drafts.entries()) {
    await page.setViewportSize({ width: index === 0 ? 1280 : 320, height: index === 0 ? 850 : 640 })
    await openDrafts.press('Enter')
    await rowFor(draft.title).getByRole('button', { name: '继续处理此文档' }).press('Enter')
    await expect(page).toHaveURL(new RegExp(`/docs/${draft.id}\\?`))
    const choice = page.getByRole('dialog', { name: '发现未确认的本地编辑' })
    await choice.getByRole('button', { name: '恢复草稿并同步' }).press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')
    await expect(editor(page)).toHaveText(draft.draftText)
    await page.getByRole('button', { name: '返回工作台' }).press('Enter')
    await expect(page).toHaveURL(/\/home$/)
  }
  await expect(reminder).toBeHidden()
})

async function rejectDraftWrites(page) {
  await page.addInitScript(() => {
    const set = Storage.prototype.setItem
    window.qaFailDraftWrites = true
    Storage.prototype.setItem = function (key, value) {
      if (window.qaFailDraftWrites && key.startsWith('copage-draft:v1:')) {
        throw new DOMException('Draft write fixture', 'QuotaExceededError')
      }
      return set.call(this, key, value)
    }
  })
}

test('a failed local draft write can download the latest formatting and clears after recovery', async ({ page, context, request }) => {
  await page.setViewportSize({ width: 320, height: 480 })
  await rejectDraftWrites(page)
  let hold = false
  let sent = false
  await page.routeWebSocket('**/ws/collab', route => {
    const server = route.connectToServer()
    route.onMessage(frame => {
      if (hold && JSON.parse(frame).type === 'op') sent = true
      else server.send(frame)
    })
  })
  await login(page, await createAccount(request))
  const docId = await createDocument(page)
  const writing = editor(page)
  const backup = page.getByRole('button', { name: '下载草稿副本' })
  hold = true
  await append(page, '未同步的校刊笔记', { acknowledge: false })
  await expect.poll(() => sent).toBe(true)
  await expect(page.locator('.editor-save-copy')).toContainText('本地草稿未写入')
  await expect(backup).toBeInViewport({ ratio: 1 })
  await writing.press('End')
  await page.keyboard.press('Control+b')
  await page.keyboard.insertText('需要保留的粗体')
  await expect(writing.locator('strong')).toHaveText('需要保留的粗体')
  const download = page.waitForEvent('download')
  await backup.press('Enter')
  const file = await readFile(await (await download).path())
  const content = JSON.parse(file.toString('utf8'))
  expect(content.format).toBe('copage')
  expect(content.content.ops).toContainEqual({ insert: '需要保留的粗体', attributes: { bold: true } })
  expect(content.content.ops).toContainEqual({ insert: '未同步的校刊笔记' })
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const before = await request.get(`${backend}/api/doc/${docId}`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  expect((await before.json()).data.revision).toBe(0)
  const imported = await request.post(`${backend}/api/doc/import`, {
    headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() },
    multipart: { file: { name: '草稿.copage.json', mimeType: 'application/json', buffer: file } },
  })
  expect(imported.ok()).toBe(true)
  const copyId = (await imported.json()).data.id
  expect(copyId).not.toBe(docId)
  const copy = await request.get(`${backend}/api/doc/${copyId}`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  expect((await copy.json()).data.content.ops).toContainEqual({ insert: '需要保留的粗体', attributes: { bold: true } })

  await page.evaluate(() => { window.qaFailDraftWrites = false })
  await append(page, '恢复存储', { acknowledge: false })
  await expect(backup).toHaveCount(0)
  await expect(saved(page)).toHaveText('正在保存…')
  await page.evaluate(() => { window.qaFailDraftWrites = true })
  await append(page, '并等待保存', { acknowledge: false })
  await expect(backup).toBeVisible()
  hold = false
  await context.setOffline(true)
  await expect(saved(page)).toHaveText('有修改尚未同步')
  await context.setOffline(false)
  await expect(saved(page)).toHaveText('所有修改已保存')
  await expect(backup).toHaveCount(0)
  await expect(writing).toContainText('并等待保存')
})

test('the draft backup resumes navigation only for the same live session', async ({ page, context, request }) => {
  const owner = await createAccount(request)
  const other = await createAccount(request)
  await page.setViewportSize({ width: 320, height: 480 })
  await rejectDraftWrites(page)
  await page.routeWebSocket('**/ws/collab', route => {
    const server = route.connectToServer()
    route.onMessage(frame => {
      if (JSON.parse(frame).type !== 'op') server.send(frame)
    })
  })
  await login(page, owner)
  const source = '/docs?scope=owned&keyword=' + encodeURIComponent('校刊')
  const heading = page.getByRole('heading', { name: '请先备份未确认内容' })
  const resume = page.getByRole('button', { name: '已备份，继续浏览' })

  for (const changeAccount of [false, true]) {
    const id = await createDocument(page)
    await page.goto(`/docs/${id}?returnTo=${encodeURIComponent(source)}`)
    await expect(saved(page)).toHaveText('所有修改已保存')
    await append(page, '离开前还没同步的校刊内容', { acknowledge: false })
    await expect(page.getByRole('button', { name: '下载草稿副本' })).toBeVisible()
    await page.getByRole('button', { name: '返回文档列表' }).press('Enter')
    await expect(heading).toBeFocused()
    await expect(page.getByRole('textbox', { name: '未确认内容备份' })).toHaveValue('离开前还没同步的校刊内容\n')
    await expect(resume).toBeVisible()
    if (!changeAccount) {
      await resume.press('Enter')
      await expect(page.getByRole('region', { name: '文档列表' })).toBeVisible()
      await expect(page.getByRole('textbox', { name: '按文档标题筛选' })).toHaveValue('校刊')
      continue
    }
    const secondTab = await context.newPage()
    await login(secondTab, other)
    const relogin = page.getByRole('button', { name: '已备份，继续登录' })
    await expect(resume).toHaveCount(0)
    await expect(relogin).toBeVisible()
    await expect(heading).toBeVisible()
    await relogin.press('Enter')
    await expect(page).toHaveURL(/\/login$/)
    await expect(page.getByLabel('用户名')).toBeVisible()
    await expect(heading).toHaveCount(0)
    await secondTab.close()
  }
})

test('the online collaborator roster stays accessible and follows live membership', async ({ page, browser, context, request }) => {
  const owner = await createAccount(request)
  const members = [await createAccount(request), await createAccount(request)]
  await login(page, owner)
  const id = await createDocument(page)
  await append(page, '文稿初稿和采访提纲')
  const peerContexts = []
  try {
    for (const member of members) {
      await grantEditor(page, request, id, member.username)
      const peerContext = await browser.newContext({ baseURL: new URL(page.url()).origin })
      peerContexts.push(peerContext)
      const peer = await peerContext.newPage()
      await login(peer, member)
      await peer.goto(`/docs/${id}`)
      await expect(saved(peer)).toHaveText('所有修改已保存')
    }

    const presence = page.getByRole('group', { name: '在线协作者' })
    const threePeople = presence.getByLabel('查看在线协作者（3 位）')
    const roster = presence.getByRole('list', { name: '在线协作者名单' })
    const panel = presence.locator('.editor-presence-panel')
    const status = page.locator('.editor-status-row')
    const peer = peerContexts[0].pages()[0]
    const peerLabel = page.locator('.remote-cursor-label').filter({ hasText: members[0].username })
    for (const [width, height] of [[1280, 850], [320, 480]]) {
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
      await peer.setViewportSize({ width, height })
      await editor(peer).click()
      await peer.keyboard.press('Home')
      await peer.keyboard.press('ArrowRight')
      await expect(peerLabel).toHaveCSS('opacity', '1')
      await expect(peerLabel).toHaveCSS('opacity', '0')
      await expect(peerLabel.locator('..')).toBeVisible()
      await peer.keyboard.press('ArrowRight')
      await expect(peerLabel).toHaveCSS('opacity', '1')
      await expect(threePeople).toBeVisible()
      await expect(threePeople).toHaveText(/\+1$/)
      const rowHeight = (await status.boundingBox()).height
      await page.getByRole('button', { name: '更多文档操作' }).focus()
      await page.keyboard.press('Tab')
      await expect(threePeople).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(roster.getByRole('listitem')).toHaveCount(3)
      for (const person of [owner, ...members]) {
        await expect(roster.getByText(person.username, { exact: true })).toBeVisible()
      }
      await expect(panel).toBeInViewport({ ratio: 1 })
      expect((await status.boundingBox()).height).toBe(rowHeight)
      await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
      await page.keyboard.press('Tab')
      await expect(roster).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(roster).toBeHidden()
      await expect(threePeople).toBeFocused()

      await threePeople.click()
      await expect(roster).toBeVisible()
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }))
      const writingArea = await editor(page).boundingBox()
      await page.mouse.click(writingArea.x + 12, writingArea.y + 24)
      await expect(roster).toBeHidden()
      await expect(editor(page)).toBeFocused()
    }

    await threePeople.press('Enter')
    await peerContexts.pop().close()
    await expect(roster.getByRole('listitem')).toHaveCount(2)
    await expect(roster.getByText(members[1].username, { exact: true })).toHaveCount(0)
    await peerContexts.pop().close()
    await expect(roster.getByRole('listitem')).toHaveCount(1)
    await expect(roster.getByText(owner.username, { exact: true })).toBeVisible()
    await context.setOffline(true)
    await expect(presence).toHaveCount(0)
    await expect(saved(page)).toHaveText('等待同步')
    await expect(page.locator('.editor-save-copy')).toHaveText('暂不可编辑 · 等待同步')
    await expect(editor(page)).toHaveAttribute('aria-placeholder', '暂无正文')
    await expect(page.getByRole('button', { name: '格式工具', exact: true })).toBeDisabled()
    await context.setOffline(false)
    await expect(presence.getByLabel('查看在线协作者（1 位）')).toBeVisible()
    await expect(page.getByRole('button', { name: '格式工具', exact: true })).toBeEnabled()
    await expect(roster).toBeHidden()
    await append(page, '继续写校刊')
  } finally {
    await Promise.all(peerContexts.map(peer => peer.close()))
  }
})

test('local writing keeps collaborator names from covering the text', async ({ page, context, request }, testInfo) => {
  await login(page, await createAccount(request, '主编'))
  const member = await createAccount(request, '同伴编辑')
  const wire = await context.newCDPSession(page)
  const otherBrowser = await chromium.launch({ channel: testInfo.project.use.channel })
  const paragraph = '校刊初稿请核对标题和时间。'
  const label = page.locator('.remote-cursor-label').filter({ hasText: '同伴编辑' })
  const caret = label.locator('..')
  const presence = page.getByRole('group', { name: '在线协作者' }).getByLabel('查看在线协作者（2 位）')
  try {
    const peer = await otherBrowser.newPage({ baseURL: process.env.COPAGE_E2E_FRONTEND_ORIGIN })
    await login(peer, member)
    for (const [width, height] of [[1280, 850], [320, 640]]) {
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
      await peer.setViewportSize({ width, height })
      await page.goto('/home')
      const id = await createDocument(page)
      await append(page, paragraph)
      await editor(page).press('End')
      await page.keyboard.press('Enter')
      await page.keyboard.insertText('根据会上记录补充。')
      await expect(saved(page)).toHaveText('所有修改已保存')
      await grantEditor(page, request, id, member.username)
      await peer.goto(`/docs/${id}`)
      await expect(saved(peer)).toHaveText('所有修改已保存')
      await expect(presence).toBeVisible()
      const layer = page.locator('.remote-cursor-layer')
      await expect(layer).not.toHaveAttribute('data-writing', 'true')
      await editor(peer).locator('p').nth(1).click({ position: { x: 8, y: 10 } })
      await peer.keyboard.press('Home')
      await peer.keyboard.press('ArrowRight')
      await expect(label).toHaveCSS('opacity', '1')

      await editor(page).press('Control+Home')
      await page.keyboard.insertText('校对：')
      const first = editor(page).locator('p').first()
      await expect(first).toHaveText('校对：' + paragraph)
      const paintedOverlap = await label.evaluate(element => {
        const name = element.getBoundingClientRect()
        const range = document.createRange()
        range.selectNodeContents(document.querySelector('.ql-editor p'))
        const opacity = Number(getComputedStyle(element).opacity)
        return [...range.getClientRects()].reduce((overlap, text) => overlap + opacity *
          Math.max(0, Math.min(name.right, text.right) - Math.max(name.left, text.left)) *
          Math.max(0, Math.min(name.bottom, text.bottom) - Math.max(name.top, text.top)), 0)
      })
      await page.screenshot({ path: testInfo.outputPath(`typing-${width}.png`) })
      expect(paintedOverlap).toBe(0)
      await expect(caret).toBeVisible()
      await expect(presence).toBeVisible()

      await expect(layer).not.toHaveAttribute('data-writing', 'true')
      await expect(label).toHaveCSS('opacity', '0')
      await peer.keyboard.press('ArrowRight')
      await expect(label).toHaveCSS('opacity', '1')
      await editor(page).press('Control+Home')
      await wire.send('Input.imeSetComposition', { text: 'bianji', selectionStart: 6, selectionEnd: 6 })
      await expect(first).toHaveText('bianji校对：' + paragraph)
      await expect(saved(page)).toHaveText('正在输入')
      await expect(label).toHaveCSS('opacity', '0')
      await expect(caret).toBeVisible()
      await page.screenshot({ path: testInfo.outputPath(`composition-${width}.png`) })
      await wire.send('Input.insertText', { text: '编者：' })
      await expect(saved(page)).toHaveText('所有修改已保存')
      await expect(editor(peer).locator('p').first()).toHaveText('编者：校对：' + paragraph)
      await expect(layer).not.toHaveAttribute('data-writing', 'true')
      await expect(label).toHaveCSS('opacity', '0')
      await peer.keyboard.press('ArrowRight')
      await expect(label).toHaveCSS('opacity', '1')
      await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
    }
  } finally {
    await Promise.all([wire.detach(), otherBrowser.close()])
  }
})

test('collaborator names stay inside the writing area at both line ends', async ({ page, browser, request }) => {
  const nickname = '远端校对员拼版前请核对所有页面'
  await login(page, await createAccount(request))
  const documentId = await createDocument(page)
  await append(page, '阅'.repeat(96))
  const member = await createAccount(request, nickname)
  await grantEditor(page, request, documentId, member.username)
  const peerContext = await browser.newContext({ baseURL: new URL(page.url()).origin })
  try {
    const peer = await peerContext.newPage()
    await login(peer, member)
    await peer.goto(`/docs/${documentId}`)
    await expect(saved(peer)).toHaveText('所有修改已保存')
    const presence = page.getByRole('group', { name: '在线协作者' })
    await expect(presence.getByLabel('查看在线协作者（2 位）')).toBeVisible()
    const layer = page.locator('.remote-cursor-layer')
    const label = layer.locator('.remote-cursor-label').filter({ hasText: nickname })
    const caret = label.locator('..')
    const html = page.locator('html')

    for (const [width, height] of [[1280, 850], [320, 640]]) {
      await page.setViewportSize({ width, height })
      await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
      await peer.setViewportSize({ width, height })
      await expect(layer).not.toHaveAttribute('data-writing', 'true')
      await editor(peer).locator('p').first().click({ position: { x: 16, y: 10 } })
      await peer.keyboard.press('Home')
      await peer.keyboard.press('ArrowRight')
      await expect(label).toHaveCSS('opacity', '1')
      const writingArea = await layer.boundingBox()
      const firstCaret = await caret.boundingBox()
      expect((await label.boundingBox()).x).toBeCloseTo(firstCaret.x, 0)

      await peer.keyboard.press('End')
      await peer.keyboard.press('ArrowLeft')
      await expect.poll(async () => (await caret.boundingBox()).x).toBeGreaterThan(writingArea.x + writingArea.width * 0.8)
      await expect(label).toHaveCSS('opacity', '1')
      const endCaret = await caret.boundingBox()
      const endLabel = await label.boundingBox()
      expect(endLabel.x + endLabel.width).toBeLessThanOrEqual(writingArea.x + writingArea.width)
      expect(endLabel.x).toBeGreaterThanOrEqual(writingArea.x)
      expect(endLabel.x + endLabel.width).toBeCloseTo(endCaret.x, 0)
      await expect(html).toHaveJSProperty('scrollWidth', width)

      await expect(label).toHaveCSS('opacity', '0')
      await expect(caret).toBeVisible()
      await expect(html).toHaveJSProperty('scrollWidth', width)
    }

    await peer.keyboard.press('End')
    await peer.keyboard.insertText('同伴的校订')
    await expect(editor(page)).toContainText('同伴的校订')
    await expect(saved(peer)).toHaveText('所有修改已保存')
  } finally {
    await peerContext.close()
  }
})

test('collaborator avatars preserve whole Unicode initials', async ({ page, browser, request }) => {
  await login(page, await createAccount(request, '主编'))
  const documentId = await createDocument(page)
  const cases = [
    { nickname: '👩‍💻编辑', expected: '👩‍💻' },
    { nickname: '𠮷田编辑', expected: '𠮷' },
    { nickname: 'e\u0301diteur', expected: 'E\u0301' },
  ]
  for (const { nickname, expected } of cases) {
    const member = await createAccount(request, nickname)
    await grantEditor(page, request, documentId, member.username)
    const peerContext = await browser.newContext({ baseURL: new URL(page.url()).origin })
    try {
      const peer = await peerContext.newPage()
      await login(peer, member)
      await peer.goto(`/docs/${documentId}`)
      await expect(saved(peer)).toHaveText('所有修改已保存')
      const trigger = page.getByLabel('查看在线协作者（2 位）')
      const avatars = trigger.locator('.ant-avatar')
      const name = avatars.filter({ hasNotText: /^主$/ }).locator('.ant-avatar-string')
      await expect(avatars.filter({ hasText: /^主$/ })).toBeVisible()
      for (const [width, height] of [[1280, 850], [320, 640]]) {
        await page.setViewportSize({ width, height })
        await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
        await expect(name).toBeVisible()
        await expect(name).toHaveText(expected)
        await trigger.press('Enter')
        const roster = page.getByRole('list', { name: '在线协作者名单' })
        await expect(roster.getByText(nickname, { exact: true })).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(roster).toBeHidden()
        await expect(trigger).toBeFocused()
        await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
      }
    } finally {
      await peerContext.close()
    }
    await expect(page.getByLabel('查看在线协作者（1 位）')).toBeVisible()
  }
})

test('a collaborator can download held edits from the editor after a permission change', async ({ page, browser, request }) => {
  await login(page, await createAccount(request))
  const reader = await createAccount(request)
  const docId = await createDocument(page)
  await grantEditor(page, request, docId, reader.username)
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const members = `${backend}/api/doc/${docId}/collaborators`
  const headers = { Authorization: `Bearer ${token}` }
  const listing = await request.get(members, { headers })
  const collaborator = (await listing.json()).data.find(member => member.username === reader.username)
  expect(collaborator).toBeTruthy()

  const viewerContext = await browser.newContext({ baseURL: new URL(page.url()).origin, viewport: { width: 320, height: 640 } })
  try {
    const peer = await viewerContext.newPage()
    let held = 0
    await peer.routeWebSocket('**/ws/collab', downstream => {
      const upstream = downstream.connectToServer()
      downstream.onMessage(message => {
        if (typeof message === 'string' && JSON.parse(message).type === 'op') held++
        else upstream.send(message)
      })
    })
    await login(peer, reader)
    await peer.goto(`/docs/${docId}`)
    await expect(saved(peer)).toHaveText('所有修改已保存')
    await append(peer, 'Unsynced collaborator text', { acknowledge: false })
    await expect.poll(() => held).toBeGreaterThan(0)

    const update = await request.put(`${members}/${collaborator.userId}`, { headers, data: { permission: 1 } })
    expect((await update.json()).code).toBe(0)
    await expect(editor(peer)).toHaveAttribute('aria-readonly', 'true')
    const action = peer.getByRole('button', { name: '备份草稿', exact: true })
    await expect(action).toBeInViewport({ ratio: 1 })
    await action.press('Enter')
    const dialog = peer.getByRole('dialog', { name: '备份未同步的编辑' })
    const downloading = peer.waitForEvent('download')
    await dialog.getByRole('button', { name: '下载纯文本草稿' }).press('Enter')
    expect(await readFile(await (await downloading).path(), 'utf8')).toContain('Unsynced collaborator text')
    await peer.keyboard.press('Escape')
    await expect(action).toBeFocused()
    await expect(editor(page)).not.toContainText('Unsynced collaborator text')
  } finally {
    await viewerContext.close()
  }
})

test('revision gaps and a missed final broadcast catch up on the same socket', async ({ page, browser, request }) => {
  const owner = await createAccount(request)
  const member = await createAccount(request)
  const ownerJoins = []
  await page.routeWebSocket('**/ws/collab', route => {
    const server = route.connectToServer()
    route.onMessage(frame => {
      if (JSON.parse(frame).type === 'join') ownerJoins.push(true)
      server.send(frame)
    })
  })
  await login(page, owner)
  const docId = await createDocument(page)
  await grantEditor(page, request, docId, member.username)
  const peerContext = await browser.newContext({ baseURL: new URL(page.url()).origin })
  const dropped = []
  const requests = []
  const heartbeat = []
  let peerSockets = 0
  try {
    const peer = await peerContext.newPage()
    const secondary = process.env.COPAGE_E2E_SECONDARY_BACKEND_ORIGIN
    const browserOrigin = new URL(page.url()).origin
    const primarySocket = backend.replace('http:', 'ws:')
    const secondarySocket = secondary.replace('http:', 'ws:')
    // Keep the shared HTTP origin and send only the peer's WebSocket to backend B.
    await peer.route(url => url.origin === browserOrigin && url.pathname.endsWith('.js'), async route => {
      const response = await route.fetch()
      const source = await response.text()
      if (source.includes(primarySocket)) await route.fulfill({ response, body: source.replaceAll(primarySocket, secondarySocket) })
      else await route.fulfill({ response })
    })
    await peer.routeWebSocket('**/ws/collab', route => {
      peerSockets++
      expect(new URL(route.url()).host).toBe(new URL(secondary).host)
      const server = route.connectToServer()
      let extensionSent = false
      route.onMessage(frame => {
        requests.push(JSON.parse(frame))
        server.send(frame)
      })
      server.onMessage(frame => {
        const message = JSON.parse(frame)
        if (message.type === 'op' && [1, 3].includes(message.revision)) dropped.push(message.revision)
        else {
          if (message.type === 'pong') heartbeat.push(message.revision)
          route.send(frame)
          if (message.type === 'sync' && !extensionSent) {
            extensionSent = true
            route.send(JSON.stringify({ type: 'future-editor-event', docId, permission: 0 }))
          }
        }
      })
    })
    await login(peer, member)
    await peer.goto(`/docs/${docId}`)
    await expect(saved(peer)).toHaveText('所有修改已保存')

    await append(page, 'one ')
    await expect.poll(() => dropped).toContain(1)
    await append(page, 'two ')
    await expect(editor(peer)).toHaveText('one two')
    expect(requests.some(message => message.type === 'history_request' && message.afterRevision === 0 && message.throughRevision === 2)).toBe(true)

    await append(page, 'final')
    await expect.poll(() => dropped).toEqual([1, 3])
    await expect(editor(peer)).toHaveText('one two final', { timeout: 26_000 })
    expect(heartbeat).toContain(3)
    expect(requests.some(message => message.type === 'history_request' && message.afterRevision === 2 && message.throughRevision === 3)).toBe(true)
    expect(requests.filter(message => message.type === 'join')).toHaveLength(1)
    expect(ownerJoins).toHaveLength(1)
    expect(peerSockets).toBe(1)
  } finally {
    await peerContext.close()
  }
})

test('history list and preview reads keep the reader navigating the drawer', async ({ page, request }, testInfo) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const firstLine = '下周值班安排已确认。'
  const response = await request.post(`${backend}/api/doc/import`, {
    headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() },
    multipart: { file: { name: '编辑部交接.txt', mimeType: 'text/plain',
      buffer: Buffer.from(firstLine + '\n\n' + '会议记录待复核。\n'.repeat(14)) } },
  })
  expect(response.ok()).toBe(true)
  const imported = await response.json()
  expect(imported.code).toBe(0)
  const id = imported.data.id
  const drawer = page.getByRole('dialog', { name: '历史版本' })
  const body = drawer.locator('.ant-drawer-body')
  const version = drawer.getByRole('button', { name: '查看版本 0', exact: true })
  const refresh = drawer.getByRole('button', { name: '刷新列表' })
  const preview = drawer.getByRole('region', { name: '版本 0 预览' })
  const historyPath = url => url.pathname === `/api/doc/${id}/history`
  const previewPath = url => url.pathname === `/api/doc/${id}/history/0`

  for (const [width, height, reducedMotion] of [[1280, 850, 'no-preference'], [320, 640, 'reduce']]) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ reducedMotion })
    await page.goto('/docs/' + id)
    await expect(saved(page)).toHaveText('所有修改已保存')
    const failList = Promise.withResolvers()
    const recoverList = Promise.withResolvers()
    const listStatus = drawer.getByRole('status').filter({ hasText: '正在读取历史版本…' })
    const firstError = drawer.getByRole('alert').filter({ hasText: '历史版本未能读取' })
    let listReads = 0
    await page.route(historyPath, async route => {
      listReads += 1
      if (listReads === 1) {
        await failList.promise
        await route.fulfill({ status: 503, json: { code: 503, message: '服务暂不可用，请稍后重试。' } })
      } else {
        await recoverList.promise
        await route.continue()
      }
    })
    try {
      await page.getByRole('button', { name: '更多文档操作' }).press('Enter')
      await page.getByRole('menuitem', { name: '历史版本' }).press('Enter')
      await expect(listStatus).toBeVisible()
      await expect.poll(async () => Math.round((await drawer.boundingBox())?.x ?? -1)).toBe(Math.max(0, width - 720))
      await expect(drawer.getByText('暂无数据')).toHaveCount(0)
      failList.resolve()
      await expect(firstError).toContainText('服务暂不可用')
      await expect(drawer.getByText('暂无数据')).toHaveCount(0)
      await expect(refresh).toBeInViewport({ ratio: 1 })
      await refresh.focus()
      await page.screenshot({ path: testInfo.outputPath(`history-read-error-after-${width}.png`) })
      await page.keyboard.press('Enter')
      await expect(listStatus).toBeVisible()
      await expect(refresh).toBeDisabled()
      await expect(refresh).toBeFocused()
      await page.screenshot({ path: testInfo.outputPath(`history-read-wait-after-${width}.png`) })
      recoverList.resolve()
      await expect(refresh).toBeEnabled()
      await expect(refresh).toBeFocused()
      await expect(version).toBeEnabled()
      await page.keyboard.press('Shift+Tab')
      await expect(version).toBeFocused()
      expect(listReads).toBe(2)
    } finally {
      failList.resolve()
      recoverList.resolve()
      await page.unroute(historyPath)
    }

    const deferredList = Promise.withResolvers()
    await page.route(historyPath, async route => {
      await deferredList.promise
      await route.continue()
    }, { times: 1 })
    try {
      await refresh.press('Enter')
      await expect(listStatus).toBeVisible()
      const close = drawer.getByRole('button', { name: 'Close' })
      await close.focus()
      deferredList.resolve()
      await expect(version).toBeEnabled()
      await expect(close).toBeFocused()
    } finally {
      deferredList.resolve()
    }
    await expect(version).toBeEnabled()
    for (const failed of [false, true]) {
      const held = Promise.withResolvers()
      await page.route(previewPath, async route => {
        await held.promise
        if (failed) await route.fulfill({ status: 503, json: { code: 503, message: '暂时无法读取版本' } })
        else await route.continue()
      }, { times: 1 })
      try {
        await version.press('Enter')
        await expect(preview).toBeFocused()
        const loading = preview.getByRole('status')
        await expect(loading).toHaveText('正在加载版本…')
        await expect(loading).toBeInViewport({ ratio: 1 })
        await page.keyboard.press('Shift+Tab')
        await expect(refresh).toBeFocused()
        const scroll = await body.evaluate(el => el.scrollTop)
        held.resolve()
        const settled = failed ? preview.getByRole('alert') : preview.getByText(firstLine, { exact: true })
        await expect(settled).toBeVisible()
        await expect(refresh).toBeFocused()
        expect(await body.evaluate(el => el.scrollTop)).toBe(scroll)
      } finally {
        held.resolve()
      }
    }

    await page.keyboard.press('Tab')
    const retry = preview.getByRole('button', { name: '重试此版本' })
    await expect(retry).toBeFocused()
    const recovered = Promise.withResolvers()
    await page.route(previewPath, async route => {
      await recovered.promise
      await route.continue()
    }, { times: 1 })
    try {
      await page.keyboard.press('Enter')
      await expect(preview).toBeFocused()
      await expect(preview.getByRole('status')).toHaveText('正在加载版本…')
    } finally {
      recovered.resolve()
    }
    await expect(preview.getByText(firstLine, { exact: true })).toBeVisible()
    await expect(preview).toBeFocused()
    await expect(drawer.getByText(/当前版本：0/)).toBeVisible()
    await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
    await expect(version).toHaveAttribute('aria-expanded', 'true')
    const returnToVersion = preview.getByRole('button', { name: '返回版本列表', exact: true })
    if (width === 320) {
      await returnToVersion.press('Enter')
      await expect(version).toBeFocused()
      await expect(version).toBeInViewport({ ratio: 1 })
      await expect(version).toHaveAttribute('aria-expanded', 'true')
      expect((await version.boundingBox()).y).toBeGreaterThanOrEqual((await body.boundingBox()).y + 4)
    } else {
      const list = await drawer.getByRole('region', { name: '版本列表', exact: true }).boundingBox()
      expect(list.x + list.width).toBeLessThan((await preview.boundingBox()).x)
      await expect(returnToVersion).toBeHidden()
    }
  }
})

test('history preview restores the old text as a new revision', async ({ page, request }) => {
  await login(page, await createAccount(request))
  await createDocument(page)
  await append(page, 'First revision')
  await append(page, ' second revision')
  await tool(page, '历史版本')
  const drawer = page.getByRole('dialog', { name: '历史版本' })
  await drawer.getByRole('button', { name: '查看版本 1', exact: true }).click()
  const preview = drawer.getByRole('region', { name: '版本 1 预览' })
  await expect(preview.getByText('First revision', { exact: true })).toBeVisible()
  await preview.getByRole('button', { name: '恢复此版本' }).click()
  await page.getByRole('button', { name: '确认恢复', exact: true }).click()
  await expect(drawer.getByText(/当前版本：3/)).toBeVisible()
  await drawer.getByRole('button', { name: 'Close' }).click()
  await expect(editor(page)).toHaveText('First revision')
  await page.reload()
  await expect(editor(page)).toHaveText('First revision')
})

test('search excerpts keep their match highlight in forced colors', async ({ page, request }, testInfo) => {
  await login(page, await createAccount(request))
  await createDocument(page)
  const documentTitle = '校刊｜Shiori 交接'
  await rename(page, documentTitle)
  await append(page, '请核对 Shiori 报名点。再次复查 Shiori 的交接便签。')

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ forcedColors: 'active', reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    await page.goto('/search')
    const input = page.getByRole('textbox', { name: '搜索标题和正文' })
    const result = page.locator('.search-result-item').filter({ has: page.getByRole('link', { name: documentTitle, exact: true }) })
    const titleMatch = result.locator('.search-result-title mark')
    const bodyMatch = result.locator('.search-result-snippet mark').first()
    await input.fill('Shiori')
    await expect(async () => {
      await input.press('Enter')
      await expect(titleMatch).toHaveText('Shiori', { timeout: 1500 })
      await expect(bodyMatch).toHaveText('Shiori', { timeout: 1500 })
    }).toPass({ timeout: 30_000, intervals: [500, 1000, 2000] })

    async function readPaint(target) {
      return target.evaluate(element => {
        const style = getComputedStyle(element)
        return { color: style.color, background: style.backgroundColor }
      })
    }
    const titlePaint = await readPaint(titleMatch)
    expect(await readPaint(bodyMatch)).toEqual(titlePaint)
    expect(titlePaint.color).not.toBe(titlePaint.background)
    await page.screenshot({ path: testInfo.outputPath(`search-${width}.png`), animations: 'disabled' })
    await page.emulateMedia({ forcedColors: 'none' })
    await expect(bodyMatch).toHaveCSS('font-weight', '700')
    await page.emulateMedia({ forcedColors: 'active' })

    await result.getByRole('link', { name: '在正文中定位：' + documentTitle }).press('Enter')
    const find = page.getByRole('region', { name: '文档内查找与替换' })
    await expect(find.getByRole('status')).toHaveText('1 / 2')
    const body = editor(page)
    await expect(body).toContainText('请核对 Shiori 报名点。')
    await expect.poll(() => body.evaluate(() => CSS.highlights.get('copage-document-find-current')?.values().next().value?.toString())).toBe('Shiori')
    await page.screenshot({ path: testInfo.outputPath(`editor-${width}.png`), animations: 'disabled' })
    await find.getByRole('textbox', { name: '查找本文文字' }).press('Enter')
    await expect(find.getByRole('status')).toHaveText('2 / 2')
    await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
  }
})

test('search returns a saved document from a body-only keyword', async ({ page, request }, testInfo) => {
  await login(page, await createAccount(request))
  await createDocument(page)
  const docTitle = 'Search fixture ' + fresh()
  const marker = 'SearchBody' + fresh()
  await rename(page, docTitle)
  await append(page, marker)
  await page.goto('/search')
  const query = page.getByRole('textbox', { name: '搜索标题和正文' })
  await query.fill(marker)
  const hit = page.getByRole('region', { name: '搜索结果' }).getByRole('link', { name: docTitle, exact: true })
  await expect(async () => {
    await query.press('Enter')
    await expect(hit).toBeVisible({ timeout: 1_500 })
  }).toPass({ timeout: 30_000, intervals: [500, 1_000, 2_000] })
  await page.screenshot({ path: testInfo.outputPath('search-result.png') })
  await hit.click()
  await expect(editor(page)).toContainText(marker)
})

test('identical search hits expose their own access and ownership before the excerpt', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const docTitle = '校园阅读节交接清单'
  const longOwner = '校园阅读节校刊编辑部'.repeat(7)
  const hit = { title: docTitle, snippet: '正文：<strong>阅读节</strong>交接清单。' }
  await page.route('**/api/search?*', route => route.fulfill({
    json: { code: 0, data: { total: 3, list: [
      { ...hit, id: 101, isOwner: true },
      { ...hit, id: 102, isOwner: false, permission: 1, ownerName: longOwner },
      { ...hit, id: 103, ownerId: 28 },
    ] } },
  }))

  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 480 })
    await page.goto('/search?' + new URLSearchParams({ q: '阅读节' }))
    const hits = page.getByRole('link', { name: docTitle, exact: true })
    await expect(hits).toHaveCount(3)
    for (const [id, description] of [
      [101, /我创建的.*文档 #101/],
      [102, new RegExp('只读.*' + longOwner + '.*文档 #102')],
      [103, /打开后查看权限.*用户 #28.*文档 #103.*更新时间未知/],
    ]) {
      const row = page.getByRole('listitem').filter({ has: page.locator(`[data-document-id="${id}"]`) })
      const titleLink = row.getByRole('link', { name: docTitle, exact: true })
      const passage = row.getByRole('link', { name: '在正文中定位：' + docTitle })
      await expect(titleLink).toHaveAccessibleDescription(description)
      await titleLink.focus()
      await page.keyboard.press('Tab')
      await expect(passage).toBeFocused()
      await expect(passage).toHaveAccessibleDescription(description)
      expect(await row.evaluate(element =>
        element.querySelector('.search-result-metadata').getBoundingClientRect().bottom
          <= element.querySelector('.search-excerpt').getBoundingClientRect().top)).toBe(true)
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
  }
})

test('search locates a deep body passage and returns to the invoking result', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const id = await createDocument(page)
  const docTitle = '校刊归档 ' + fresh()
  const marker = 'Passage' + fresh()
  await rename(page, docTitle)
  await editor(page).click()
  await page.keyboard.insertText([...Array(40).fill('记录志愿者签到、书目归还与场地整理。'), marker].join('\n'))
  await expect(editor(page)).toContainText(marker)
  await expect(saved(page)).toHaveText('所有修改已保存')
  const searchQuery = page.getByRole('textbox', { name: '搜索标题和正文' })
  const result = page.getByRole('link', { name: docTitle, exact: true })
  const locate = page.getByRole('link', { name: '在正文中定位：' + docTitle, exact: true })
  const findQuery = page.getByRole('textbox', { name: '查找本文文字' })
  const searchPath = '/search?' + new URLSearchParams({ q: marker })
  await page.goto('/search')
  await searchQuery.fill(marker)
  await expect(async () => {
    await searchQuery.press('Enter')
    await expect(locate).toBeVisible({ timeout: 1_500 })
  }).toPass({ timeout: 30_000, intervals: [500, 1_000, 2_000] })

  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 480 : 850 })
    await page.goto(searchPath)
    const snippet = page.locator('.search-result-snippet')
    await expect(snippet.locator('mark')).toHaveText(marker)
    await expect.poll(() => snippet.evaluate(element => {
      const bounds = element.getBoundingClientRect()
      const marks = [...element.querySelector('mark').getClientRects()]
      return marks.length > 0 && marks.every(rect => rect.top >= bounds.top - 1 && rect.bottom <= bounds.bottom + 1)
    })).toBe(true)
    if (width === 320) {
      const expand = page.getByRole('button', { name: /展开.*的正文摘要/ })
      const collapse = page.getByRole('button', { name: /收起.*的正文摘要/ })
      const compact = await snippet.textContent()
      await expand.press('Enter')
      await expect(collapse).toBeFocused()
      expect((await snippet.textContent()).length).toBeGreaterThan(compact.length)
      await collapse.press('Enter')
      await expect(expand).toBeFocused()
      await expect(snippet).toHaveText(compact)
    }
    let release
    const delayed = new Promise(resolve => { release = resolve })
    await page.route(url => url.pathname === `/api/doc/${id}`, async route => {
      await delayed
      await route.fulfill({ status: 503, json: { code: 503, message: '正文暂时无法加载' } })
    }, { times: 1 })
    try {
      await locate.press('Enter')
      await expect(page.getByText('正在读取正文…')).toBeVisible()
      await expect(findQuery).toHaveCount(0)
    } finally {
      release()
    }
    await expect(page.getByRole('heading', { name: '文档加载失败' })).toBeVisible()
    await expect(findQuery).toHaveCount(0)
    await page.getByRole('button', { name: '重试加载' }).press('Enter')
    await expect(findQuery).toBeFocused()
    await expect(findQuery).toHaveValue(marker)
    await expect(page.locator('.document-find-count')).toHaveText('1 / 1')
    await expect(editor(page).getByText(marker, { exact: true })).toBeInViewport({ ratio: 1 })
    await page.getByRole('button', { name: '返回搜索结果' }).press('Enter')
    await expect(searchQuery).toHaveValue(marker)
    await expect(locate).toBeFocused()
    await result.press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')
    await expect(findQuery).toHaveCount(0)
    await page.goBack()
    await expect(result).toBeFocused()
    await locate.press('Enter')
    await expect(findQuery).toHaveValue(marker)
    await page.goBack()
    await expect(locate).toBeFocused()
    await expect(locate).toBeInViewport({ ratio: 1 })
  }

  const staleSearch = '/search?q=此前段落已经移除'
  await page.goto(`/docs/${id}?` + new URLSearchParams({ returnTo: staleSearch, find: '1' }))
  await expect(findQuery).toHaveValue('此前段落已经移除')
  await expect(page.locator('.document-find-count')).toHaveText('没有匹配的文字')
  await page.goto('/search?' + new URLSearchParams({ q: docTitle }))
  await expect(result).toBeVisible()
  await expect(locate).toHaveCount(0)
})

test('search drafts and expanded excerpts survive both document return paths', async ({ page, request }, testInfo) => {
  await login(page, await createAccount(request))
  const marker = 'Salon' + fresh()
  const alternate = 'Schedule' + fresh()
  const requestedKeywords = []
  page.on('request', request => {
    const url = new URL(request.url())
    if (url.pathname === '/api/search') requestedKeywords.push(url.searchParams.get('q'))
  })
  const docTitles = ['排班纪要', '场地交接']
  const context = '整理下周活动场地，核对报名人数，确认志愿者轮班。'
  const contextFor = keyword => context.repeat(3) + keyword + context.repeat(3)
  for (const docTitle of docTitles) {
    await page.goto('/home')
    await createDocument(page)
    await rename(page, docTitle)
    await editor(page).click()
    await page.keyboard.insertText([contextFor(marker), contextFor(alternate)].join('\n'))
    await expect(editor(page)).toContainText(marker)
    await expect(editor(page)).toContainText(alternate)
    await expect(saved(page)).toHaveText('所有修改已保存')
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const input = page.getByRole('textbox', { name: '搜索标题和正文' })
  const mainTitle = page.getByRole('link', { name: docTitles[0], exact: true })
  const locate = page.getByRole('link', { name: '在正文中定位：' + docTitles[0], exact: true })
  const rows = docTitles.map(docTitle => page.locator('.search-result-item').filter({
    has: page.getByRole('link', { name: docTitle, exact: true }),
  }))
  const snippets = rows.map(row => row.locator('.search-result-snippet'))
  const toggles = rows.map(row => row.getByRole('button', { name: /的正文摘要$/ }))
  const query = '/search?' + new URLSearchParams({ q: marker })
  const appliedQuery = page.getByText(`当前查询「${marker}」`, { exact: true })
  const expectOriginalQuery = async () => {
    await expect(page).toHaveURL(query)
    await expect(appliedQuery).toBeVisible()
    expect(requestedKeywords).toContain(marker)
    expect(requestedKeywords).not.toContain(alternate)
  }
  await page.goto('/search')
  await input.fill(marker)
  await expect(async () => {
    await input.press('Enter')
    for (const snippet of snippets) await expect(snippet.locator('mark')).toHaveText(marker, { timeout: 1500 })
  }).toPass({ timeout: 30_000, intervals: [500, 1000, 2000] })

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.goto(query)
    for (const snippet of snippets) await expect(snippet.locator('mark')).toHaveText(marker)
    await input.fill(alternate)
    await input.blur()
    await expectOriginalQuery()
    await expect(page.locator('.search-results .ant-list')).toHaveCSS('background-color', 'rgb(255, 255, 255)')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width)
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.screenshot({ path: testInfo.outputPath(`after-${width}.png`), animations: 'disabled' })
    if (width === 1280) {
      const arrow = mainTitle.locator('.anticon')
      await mainTitle.hover()
      await expect(arrow).toHaveCSS('transform', 'none')
      await page.emulateMedia({ reducedMotion: 'no-preference' })
      await expect(arrow).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 3, 0)')
      await page.emulateMedia({ reducedMotion: 'reduce' })
      await page.mouse.move(0, 0)
    }
    if (width === 320) {
      for (const toggle of toggles) {
        await expect(toggle).toHaveAttribute('aria-expanded', 'false')
        await toggle.press('Enter')
        await expect(toggle).toHaveAttribute('aria-expanded', 'true')
      }
    }
    const shownExcerpts = await Promise.all(snippets.map(snippet => snippet.textContent()))
    const expectExcerpts = async () => {
      for (const [index, snippet] of snippets.entries()) {
        await expect(snippet).toHaveText(shownExcerpts[index])
        if (width === 320) await expect(toggles[index]).toHaveAttribute('aria-expanded', 'true')
      }
    }
    await locate.press('Enter')
    await expect(page.getByRole('textbox', { name: '查找本文文字' })).toHaveValue(marker)
    await page.getByRole('button', { name: '返回搜索结果' }).press('Enter')
    await expect(locate).toBeFocused()
    await expect(locate).toBeInViewport({ ratio: 1 })
    await expectExcerpts()
    await expect(input).toHaveValue(alternate)
    await expectOriginalQuery()
    await page.screenshot({ path: testInfo.outputPath(`excerpt-return-button-${width}.png`), animations: 'disabled' })

    await input.fill('')
    await mainTitle.press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')
    await page.goBack()
    await expect(mainTitle).toBeFocused()
    await expect(mainTitle).toBeInViewport({ ratio: 1 })
    await expectExcerpts()
    await expect(input).toHaveValue('')
    await expectOriginalQuery()
    await page.screenshot({ path: testInfo.outputPath(`excerpt-return-history-${width}.png`), animations: 'disabled' })

    await input.fill(alternate)
    await locate.press('Enter')
    await expect(page.getByRole('textbox', { name: '查找本文文字' })).toHaveValue(marker)
    const heldSearch = Promise.withResolvers()
    const results = page.getByRole('region', { name: '搜索结果' })
    await page.route(url => url.pathname === '/api/search' && url.searchParams.get('q') === marker, async route => {
      await heldSearch.promise
      await route.fulfill({ status: 503, json: { code: 503, message: '搜索暂时无法加载，请重试。' } })
    }, { times: 1 })
    try {
      await page.getByRole('button', { name: '返回搜索结果' }).press('Enter')
      await expect(results).toHaveAttribute('aria-busy', 'true')
      await expect(rows[0]).toHaveCount(0)
      await expect(input).toHaveValue(alternate)
      await expectOriginalQuery()
      await page.screenshot({ path: testInfo.outputPath(`loading-${width}.png`), animations: 'disabled' })
    } finally {
      heldSearch.resolve()
    }
    const retry = results.getByRole('button', { name: '重试搜索' })
    await expect(retry).toBeVisible()
    await expectOriginalQuery()
    await page.screenshot({ path: testInfo.outputPath(`failure-${width}.png`), animations: 'disabled' })
    await retry.press('Enter')
    await expect(results).toBeFocused()
    await expectExcerpts()
    await expect(input).toHaveValue(alternate)
    await expectOriginalQuery()

    if (width === 320) {
      await input.fill(alternate)
      await input.press('Enter')
      for (const [index, snippet] of snippets.entries()) {
        await expect(snippet.locator('mark')).toHaveText(alternate)
        await expect(toggles[index]).toHaveAttribute('aria-expanded', 'false')
      }
      await expect(appliedQuery).toHaveCount(0)
      expect(requestedKeywords).toContain(alternate)
      await input.fill('无命中' + fresh())
      await input.press('Enter')
      await expect(page.getByRole('status')).toHaveText('没有找到相关文档')
      await page.screenshot({ path: testInfo.outputPath('empty-320.png'), animations: 'disabled' })
    }
  }
})

test('keyboard pagination and retry resume at the search results', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const marker = '阅读节策划'
  for (let index = 1; index <= 12; index += 1) {
    const response = await request.post(`${backend}/api/doc`, {
      headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() },
      data: { title: marker + ' ' + String(index).padStart(2, '0') },
    })
    expect(response.ok()).toBe(true)
    expect((await response.json()).code).toBe(0)
  }

  const path = '/search?q=' + encodeURIComponent(marker)
  const onSecondPage = url => url.pathname === '/api/search' && url.searchParams.get('page') === '2'
  const next = page.locator('li[title="下一页"]')
  const results = page.getByRole('region', { name: '搜索结果' })
  const query = page.getByRole('textbox', { name: '搜索标题和正文' })
  const first = results.getByRole('heading').first().getByRole('link')

  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 760 })
    await page.goto(path)
    await expect(next).toBeVisible()
    let release
    const delayed = new Promise(resolve => { release = resolve })
    await page.route(onSecondPage, async route => {
      await delayed
      await route.fulfill({ status: 503, json: { code: 503, message: '搜索服务暂时不可用' } })
    }, { times: 1 })

    try {
      await next.scrollIntoViewIfNeeded()
      await next.press('Enter')
      await expect(results).toBeFocused()
      await expect(results).toHaveAttribute('aria-busy', 'true')
      await expect(page.getByRole('status')).toHaveText('正在搜索…')
      await expect(first).toHaveCount(0)
    } finally {
      release()
    }
    await expect(results.getByRole('alert')).toBeVisible()
    await expect(results).toBeFocused()
    await page.keyboard.press('Tab')
    const retry = results.getByRole('button', { name: '重试搜索' })
    await expect(retry).toBeFocused()
    await retry.press('Enter')
    await expect(page.getByRole('status')).toContainText('第 2 页')
    await expect(first).toBeInViewport({ ratio: 1 })
    await expect(results).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(first).toBeFocused()
    const returnedName = await first.getAttribute('aria-label')
    await first.press('Enter')
    await expect(editor(page)).toBeVisible()
    await page.getByRole('button', { name: '返回搜索结果' }).press('Enter')
    await expect(page).toHaveURL(url => url.searchParams.get('page') === '2')
    await expect(results.getByRole('link', { name: returnedName, exact: true })).toBeFocused()

    await page.goto(path)
    await expect(next).toBeVisible()
    let resume
    const paused = new Promise(resolve => { resume = resolve })
    await page.route(onSecondPage, async route => {
      await paused
      await route.continue()
    }, { times: 1 })
    try {
      await next.press('Enter')
      await expect(results).toBeFocused()
      await query.focus()
    } finally {
      resume()
    }
    await expect(first).toBeVisible()
    await expect(query).toBeFocused()
    await query.fill('没有匹配的合成搜索词')
    await query.press('Enter')
    await expect(page.getByRole('status')).toHaveText('没有找到相关文档')
    await expect(query).toBeFocused()
  }
})

test('document menus and deletion confirmation stay on screen with reduced motion', async ({ page, request }) => {
  await login(page, await createAccount(request))
  await createDocument(page)
  const docTitle = 'Popup fixture ' + fresh()
  await rename(page, docTitle)
  const docUrl = page.url()
  await page.emulateMedia({ reducedMotion: 'reduce' })

  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 850 })
    await page.goto(docUrl)
    await expect(title(page)).toHaveText(docTitle)
    await page.getByRole('button', { name: '更多文档操作' }).press('Enter')
    const editTitle = page.getByRole('menuitem', { name: '重命名', exact: true })
    await expect(editTitle).toBeInViewport({ ratio: 1 })
    await editTitle.press('Escape')
    await expect(editTitle).toBeHidden()
    await page.getByRole('button', { name: '返回文档列表' }).press('Enter')

    const entry = page.getByRole('link', { name: docTitle, exact: true })
    const row = page.locator('.ant-list-item').filter({ has: entry })
    const more = row.getByRole('button', { name: '更多操作：' + docTitle })
    await expect(row.getByRole('button')).toHaveCount(1)
    await more.press('Enter')
    const copy = page.getByRole('menuitem', { name: '创建副本', exact: true })
    await expect(copy).toBeInViewport({ ratio: 1 })
    await copy.press('Escape')
    await expect(copy).toBeHidden()
    await more.press('Enter')
    const remove = page.getByRole('menuitem', { name: '移入回收站' })
    await expect(remove).toBeInViewport({ ratio: 1 })
    await remove.press('Enter')
    const cancel = page.getByRole('dialog', { name: '移入回收站？' }).getByRole('button', { name: /^取\s*消$/ })
    await expect(cancel).toBeInViewport({ ratio: 1 })
    await cancel.press('Enter')
    await expect(cancel).toBeHidden()
    await expect(more).toBeFocused()
    await expect(entry).toBeVisible()
  }
})

test('deleting one of two same-title documents confirms its identity and keeps keyboard focus', async ({ page, request }, testInfo) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const dialog = page.getByRole('dialog', { name: '移入回收站？' })
  const cancel = dialog.getByRole('button', { name: /^取\s*消$/ })
  const confirm = dialog.getByRole('button', { name: '移入回收站' })
  const feedback = page.locator('.document-delete-feedback')

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    const docTitle = width === 1280 ? '读书节现场签到与资料交接记录' : '读书节现场签到与资料交接记录（志愿者现场核对使用）'
    const ids = []
    for (let index = 0; index < 2; index++) {
      const response = await request.post(`${backend}/api/doc`, {
        headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() }, data: { title: docTitle },
      })
      expect(response.status()).toBe(200)
      const result = await response.json()
      expect(result.code).toBe(0)
      ids.unshift(result.data.id)
    }
    const [targetId, otherId] = ids
    await page.setViewportSize({ width, height })
    await page.goto('/docs?keyword=' + encodeURIComponent(docTitle))
    const target = page.locator(`[data-document-id="${targetId}"]`)
    const other = page.locator(`[data-document-id="${otherId}"]`)
    await expect(target).toHaveAccessibleDescription(new RegExp(`文档 #${targetId} `))
    await expect(other).toHaveAccessibleDescription(new RegExp(`文档 #${otherId} `))
    const targetRow = page.locator('.ant-list-item').filter({ has: target })
    const more = targetRow.getByRole('button', { name: '更多操作：' + docTitle })
    const remove = page.getByRole('menuitem', { name: '移入回收站' })
    const openConfirmation = async () => {
      await more.press('Enter')
      await remove.press('Enter')
    }
    await expect(more).toHaveAccessibleDescription(new RegExp(`文档 #${targetId} `))
    await openConfirmation()
    await expect(cancel).toBeFocused()
    await expect(dialog.getByText(docTitle, { exact: true })).toBeVisible()
    await expect(dialog.getByText(`文档 #${targetId}`, { exact: true })).toBeVisible()
    await expect(confirm).toBeInViewport({ ratio: 1 })
    await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
    if (width === 320) expect((await confirm.boundingBox()).height).toBeGreaterThanOrEqual(44)
    await page.keyboard.press('Tab')
    await expect(confirm).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await expect(more).toBeFocused()
    await openConfirmation()
    await expect(cancel).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(dialog).toBeHidden()
    await expect(more).toBeFocused()
    await expect(other).toBeVisible()

    let releaseDelete
    const held = new Promise(resolve => { releaseDelete = resolve })
    const hideDeleteReply = width === 320
    let deleteCalls = 0
    const deletePath = `**/api/doc/${targetId}`
    const holdDeletion = async route => {
      deleteCalls++
      await held
      if (!hideDeleteReply) return route.continue()
      const response = await route.fetch()
      expect(response.ok()).toBe(true)
      expect(await response.json()).toMatchObject({ code: 0, data: null })
      await route.fulfill({ response, status: 503, json: { code: 503 } })
    }
    await page.route(deletePath, holdDeletion)
    try {
      await openConfirmation()
      await expect(cancel).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(confirm).toBeFocused()
      await page.keyboard.press('Enter')
      const pending = dialog.getByRole('button', { name: '正在移入…' })
      await expect(pending).toBeFocused()
      await expect(cancel).toBeDisabled()
      await page.keyboard.press('Escape')
      await page.keyboard.press('Enter')
      await expect(pending).toBeVisible()
      await expect.poll(() => deleteCalls).toBe(1)
    } finally {
      releaseDelete()
    }
    await expect(dialog).toBeHidden()
    await page.unroute(deletePath, holdDeletion)
    await expect(feedback).toBeFocused()
    if (hideDeleteReply) {
      await expect(feedback).toContainText(`删除结果未确认，请核对文档 #${targetId}`)
      await page.screenshot({ path: testInfo.outputPath('document-removal-review-320.png'), animations: 'disabled' })
      await page.keyboard.press('Tab')
      await expect(feedback.getByRole('button', { name: '核对删除结果' })).toBeFocused()
      await page.keyboard.press('Enter')
    }
    await expect(target).toBeHidden()
    await expect(other).toBeVisible()
    const trash = feedback.getByRole('link', { name: '查看回收站' })
    await trash.press('Enter')
    await expect(page.getByRole('button', { name: `恢复文档 #${targetId}：${docTitle}` })).toBeVisible()
    await expect(page.getByRole('button', { name: `恢复文档 #${otherId}：${docTitle}` })).toHaveCount(0)
  }
})

test('trash restore confirmation stays with the selected document and the keyboard', async ({ page, request }, testInfo) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const name = '读书节现场签到与资料交接记录'
  const ids = []
  for (let index = 0; index < 2; index++) {
    const headers = { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() }
    const created = await request.post(`${backend}/api/doc`, { headers, data: { title: name } })
    const result = await created.json()
    expect(result.code).toBe(0)
    const deleted = await request.delete(`${backend}/api/doc/${result.data.id}`, { headers })
    expect((await deleted.json()).code).toBe(0)
    ids.unshift(result.data.id)
  }

  const [first, second] = ids.map(id => page.getByRole('button', { name: `恢复文档 #${id}：${name}` }))
  const review = page.getByRole('group', { name: /恢复「/ })
  const cancel = review.getByRole('button', { name: /^取\s*消$/ })
  const confirm = review.getByRole('button', { name: '确认恢复' })
  const query = page.getByRole('textbox', { name: '按标题查找已删除文档' })
  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.goto('/trash')
    await first.press('Enter')
    await expect(first).toHaveAttribute('aria-expanded', 'true')
    await expect(cancel).toBeFocused()
    await expect(review).toContainText(`文档 #${ids[0]}`)
    await expect(review).toContainText('原协作者将重新获得原来的权限')
    await expect(cancel).toBeInViewport({ ratio: 1 })
    await expect(confirm).toBeInViewport({ ratio: 1 })
    await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
    if (width === 320) expect((await confirm.boundingBox()).height).toBeGreaterThanOrEqual(44)
    await page.screenshot({ path: testInfo.outputPath(`trash-restore-review-${width}.png`), animations: 'disabled' })
    await page.keyboard.press('Tab')
    await expect(confirm).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(review).toBeHidden()
    await expect(first).toBeFocused()

    await page.keyboard.press('Enter')
    await expect(cancel).toBeFocused()
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await expect(second).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(review).toHaveCount(1)
    await expect(review).toContainText(`文档 #${ids[1]}`)
    await expect(first).toHaveAttribute('aria-expanded', 'false')
    await expect(cancel).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(review).toBeHidden()
    await expect(second).toBeFocused()

    await first.press('Enter')
    await expect(cancel).toBeFocused()
    await page.route('**/api/doc/trash?*', route => route.fulfill({ status: 503, json: { code: 503 } }), { times: 1 })
    await query.fill('不存在的回收站标题')
    await query.press('Enter')
    await expect(review).toBeHidden()
    await expect(page.getByText('回收站未能加载，请重试。')).toBeVisible()
    await page.getByRole('button', { name: /^重\s*试$/ }).press('Enter')
    await expect(page.getByText(/没有匹配标题/)).toBeVisible()
    await page.getByRole('button', { name: '清除查找' }).press('Enter')
    await expect(first).toBeVisible()
    await expect(second).toBeVisible()
    await expect(review).toBeHidden()
  }
})

test('clearing a trash title search keeps the keyboard ready to find another document', async ({ page, request }, testInfo) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const titles = ['周会纪要', '活动记录']
  for (const title of titles) {
    const headers = { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() }
    const created = await request.post(`${backend}/api/doc`, { headers, data: { title } })
    expect(created.ok()).toBe(true)
    const result = await created.json()
    expect(result.code).toBe(0)
    const trashed = await request.delete(`${backend}/api/doc/${result.data.id}`, { headers })
    expect((await trashed.json()).code).toBe(0)
  }

  const field = page.getByRole('textbox', { name: '按标题查找已删除文档' })
  const clear = page.getByRole('button', { name: '清除查找' })
  const refresh = page.getByRole('button', { name: '刷新回收站' })
  const list = page.getByRole('region', { name: '已删除文档' })
  const minutes = page.getByText(titles[0], { exact: true })
  const activity = page.getByText(titles[1], { exact: true })
  const unfiltered = url => url.pathname === '/api/doc/trash' && !url.searchParams.get('keyword')
  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.goto('/trash')
    await expect(minutes).toBeVisible()
    let refreshReads = 0
    const refreshing = Promise.withResolvers()
    const holdRefresh = async route => {
      refreshReads += 1
      await refreshing.promise
      await route.continue()
    }
    await page.route(unfiltered, holdRefresh)
    try {
      await refresh.press('Enter')
      await expect.poll(() => refreshReads).toBe(1)
      await expect(list).toHaveAttribute('aria-busy', 'true')
      await expect(refresh).toBeFocused()
      await expect(refresh).toHaveAttribute('aria-disabled', 'true')
      await page.keyboard.press('Enter')
      expect(refreshReads).toBe(1)
    } finally {
      refreshing.resolve()
      await page.unrouteAll({ behavior: 'wait' })
    }
    await expect(list).toHaveAttribute('aria-busy', 'false')
    expect(refreshReads).toBe(1)
    await expect(minutes).toBeVisible()
    await expect(refresh).toBeFocused()
    await field.fill('不存在的标题')
    await field.press('Enter')
    await expect(page.getByText('没有匹配标题的已删除文档', { exact: false })).toBeVisible()

    const held = Promise.withResolvers()
    const requested = page.waitForRequest(request => unfiltered(new URL(request.url())))
    await page.route(unfiltered, async route => {
      await held.promise
      await route.continue()
    }, { times: 1 })
    try {
      await clear.press('Enter')
      expect(new URL((await requested).url()).searchParams.get('page')).toBe('1')
      await expect(page).toHaveURL(url => !url.searchParams.has('keyword') && url.searchParams.get('page') === '1')
      await expect(field).toBeFocused()
      await expect(field).toHaveValue('')
      await expect(field).toBeInViewport({ ratio: 1 })
      await expect(page.getByText('正在加载…')).toBeVisible()
      await page.screenshot({ path: testInfo.outputPath(`clear-loading-${width}.png`) })
    } finally {
      held.resolve()
    }
    await expect(minutes).toBeVisible()
    await expect(activity).toBeVisible()
    await expect(field).toBeFocused()
    await page.keyboard.insertText('周会')
    await page.keyboard.press('Enter')
    await expect(page.getByText('匹配的已删除文档：1 篇')).toBeVisible()
    await expect(minutes).toBeVisible()
    await expect(activity).toHaveCount(0)

    await page.route(unfiltered, route => route.fulfill({ status: 503,
      json: { code: 503, message: '回收站未能加载，请重试。' } }), { times: 1 })
    await clear.press('Enter')
    await expect(page.getByRole('alert')).toContainText('回收站未能加载')
    await expect(field).toBeFocused()
    await expect(field).toHaveValue('')
    await expect(field).toBeInViewport({ ratio: 1 })
    await page.screenshot({ path: testInfo.outputPath(`clear-failure-${width}.png`) })

    await page.keyboard.insertText('活动')
    await page.keyboard.press('Enter')
    await expect(page.getByText('匹配的已删除文档：1 篇')).toBeVisible()
    await expect(activity).toBeVisible()
    await expect(minutes).toHaveCount(0)
    await expect(field).toBeFocused()
    await expect(page.locator('.trash-list-card .ant-spin-container')).toHaveCSS('opacity', '1')
    await page.screenshot({ path: testInfo.outputPath(`next-search-${width}.png`) })
  }
})

test('trash removes a document from the list and restores the same document and content', async ({ page, request }) => {
  await login(page, await createAccount(request))
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: 760 })
    const docId = await createDocument(page)
    const docTitle = 'Trash fixture ' + fresh()
    await rename(page, docTitle)
    await append(page, 'Recover me from trash')
    await page.getByRole('button', { name: '返回文档列表' }).press('Enter')
    const entry = page.getByRole('link', { name: docTitle, exact: true })
    const row = page.locator('.ant-list-item').filter({ has: entry })
    await row.getByRole('button', { name: '更多操作：' + docTitle }).click()
    await page.getByRole('menuitem', { name: '移入回收站' }).click()
    await page.getByRole('dialog', { name: '移入回收站？' }).getByRole('button', { name: '移入回收站' }).click()
    await expect(entry).toBeHidden()

    await page.goto('/trash')
    const restore = page.getByRole('button', { name: `恢复文档 #${docId}：${docTitle}` })
    await restore.press('Enter')
    const cancel = page.getByRole('button', { name: /^取\s*消$/ })
    const confirm = page.getByRole('button', { name: '确认恢复' })
    let release
    let restoreCalls = 0
    const held = new Promise(resolve => { release = resolve })
    await page.route(`**/api/doc/${docId}/restore`, async route => {
      restoreCalls++
      await held
      await route.continue()
    })
    try {
      await expect(cancel).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(confirm).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(page.getByText('正在恢复文档…')).toBeVisible()
      await expect(confirm).toBeFocused()
      await page.keyboard.press('Enter')
      await page.keyboard.press('Escape')
      await expect(confirm).toBeVisible()
      await expect.poll(() => restoreCalls).toBe(1)
      await expect(page.getByRole('link', { name: '打开文档' })).toHaveCount(0)
    } finally {
      release()
    }
    const restored = page.getByRole('link', { name: '打开文档' })
    await expect(restored).toBeFocused()
    await expect(restored).toBeInViewport({ ratio: 1 })
    await expect(page.getByText('回收站是空的')).toBeVisible()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp(`/docs/${docId}(\\?|$)`))
    await expect(editor(page)).toHaveText('Recover me from trash')
    await page.getByRole('button', { name: '返回回收站' }).press('Enter')
    await expect(page.getByText('回收站是空的')).toBeVisible()
  }
})

test('restoring a document respects later focus and still allows confirmation after an unknown reply', async ({ page, request }) => {
  await login(page, await createAccount(request))
  await page.setViewportSize({ width: 320, height: 640 })
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const workbench = page.getByRole('navigation', { name: '应用导航' }).getByRole('link', { name: '工作台' })
  const restored = page.getByRole('link', { name: '打开文档' })

  for (const loseReply of [false, true]) {
    const name = '活动记录'
    const headers = { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() }
    const created = await request.post(`${backend}/api/doc`, { headers, data: { title: name } })
    expect(created.ok()).toBe(true)
    const { data } = await created.json()
    const removed = await request.delete(`${backend}/api/doc/${data.id}`, { headers })
    expect((await removed.json()).code).toBe(0)

    await page.goto('/trash')
    await page.getByRole('button', { name: `恢复文档 #${data.id}：${name}` }).press('Enter')
    let release
    const held = new Promise(resolve => { release = resolve })
    const restorePath = `/api/doc/${data.id}/restore`
    const sent = page.waitForRequest(req => new URL(req.url()).pathname === restorePath)
    await page.route(`**${restorePath}`, async route => {
      await held
      if (!loseReply) { await route.continue(); return }
      const response = await route.fetch()
      expect((await response.json()).code).toBe(0)
      await route.fulfill({ response, status: 503, json: { code: 503, message: '暂未收到恢复结果' } })
    }, { times: 1 })
    try {
      await page.getByRole('button', { name: '确认恢复' }).press('Enter')
      await sent
      if (!loseReply) {
        await workbench.focus()
        await expect(workbench).toBeFocused()
      }
    } finally {
      release()
    }
    if (loseReply) {
      const review = page.getByRole('button', { name: '核对恢复结果' })
      await expect(page.locator('.trash-restore-feedback')).toBeFocused()
      await expect(restored).toHaveCount(0)
      await page.keyboard.press('Tab')
      await expect(review).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(restored).toBeFocused()
    } else {
      await expect(restored).toBeVisible()
      await expect(workbench).toBeFocused()
    }
    await expect(restored).toHaveAttribute('href', `/docs/${data.id}?returnTo=%2Ftrash`)
    if (loseReply) {
      await page.keyboard.press('Enter')
      await expect(page).toHaveURL(new RegExp(`/docs/${data.id}\\?`))
      await expect(saved(page)).toHaveText('所有修改已保存')
    }
  }
})

async function verifyDeferredEditorTools(page, id, info) {
  let text = '工作坊提纲'
  await append(page, text)
  const body = editor(page)
  const tools = page.getByRole('button', { name: '更多文档操作' })
  const historyAsset = /\/assets\/HistoryDrawer-[^/]+\.js$/
  const printAsset = /\/assets\/PrintModal-[^/]+\.js$/
  const historyReads = []
  page.on('request', req => {
    if (new URL(req.url()).pathname === `/api/doc/${id}/history`) historyReads.push(req)
  })

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    await page.reload()
    await expect(body).toContainText(text)
    await expect(saved(page)).toHaveText('所有修改已保存')
    let releaseHistory
    const pending = new Promise(resolve => { releaseHistory = resolve })
    await page.route(historyAsset, async route => {
      await pending
      await route.continue()
    })
    const waiting = page.getByRole('dialog', { name: '正在打开历史版本' })
    const history = page.getByRole('dialog', { name: '历史版本', exact: true })
    const before = historyReads.length
    try {
      await tools.press('Enter')
      await page.getByRole('menuitem', { name: '历史版本', exact: true }).press('Enter')
      const cancel = waiting.getByRole('button', { name: '取消打开' })
      await expect(waiting.getByRole('status')).toHaveText('正在加载工具，请稍候。')
      await expect(cancel).toBeInViewport({ ratio: 1 })
      await expect(cancel).toBeFocused()
      expect(historyReads.length).toBe(before)
      await page.screenshot({ path: info.outputPath(`tool-loading-${width}.png`), animations: 'disabled' })
      await page.keyboard.press('Escape')
      await expect(waiting).toBeHidden()
      await expect(tools).toBeFocused()
      await expect(history).toBeHidden()
      await tool(page, '历史版本')
      await expect(waiting).toBeVisible()
      expect(historyReads.length).toBe(before)
    } finally {
      releaseHistory()
      await page.unrouteAll({ behavior: 'wait' })
    }
    await expect(history.getByRole('button', { name: /查看版本/ }).first()).toBeVisible()
    await expect(waiting).toBeHidden()
    await page.keyboard.press('Escape')
    await expect(history).toBeHidden()
    await expect(tools).toBeFocused()
    expect(historyReads.length).toBeGreaterThan(before)

    const rejectPrintAsset = route => route.fulfill({ status: 503, body: 'Unavailable' })
    await page.route(printAsset, rejectPrintAsset)
    try {
      await body.click()
      await page.keyboard.press('Home')
      await page.keyboard.press('Shift+ArrowRight')
      await page.keyboard.press('Control+p')
      const failure = page.getByRole('dialog', { name: '无法打开打印预览' })
      const close = failure.getByRole('button', { name: '关闭提示' })
      await expect(failure.getByRole('alert')).toContainText('可以继续编辑')
      await expect(close).toBeInViewport({ ratio: 1 })
      await expect(close).toBeFocused()
      await page.screenshot({ path: info.outputPath(`tool-failure-${width}.png`), animations: 'disabled' })
      await close.press('Enter')
      await expect(failure).toBeHidden()
      await expect(body).toBeFocused()
      await expect.poll(() => page.evaluate(() => document.getSelection()?.toString())).toBe(text[0])
      await page.keyboard.press('End')
      const addition = width === 1280 ? '。' : ' 完成'
      await page.keyboard.insertText(addition)
      text += addition
      await expect(body).toContainText(text)
      await expect(saved(page)).toHaveText('所有修改已保存')
    } finally {
      await page.unroute(printAsset, rejectPrintAsset)
    }

    await page.reload()
    await expect(body).toContainText(text)
    await expect(saved(page)).toHaveText('所有修改已保存')
    await tool(page, '打印 / PDF')
    const print = page.getByRole('dialog', { name: '打印 / 另存为 PDF' })
    await expect(print.getByRole('article', { name: '打印文档预览' })).toContainText(text)
    await print.getByRole('button', { name: /^关\s*闭$/ }).press('Enter')
    await expect(print).toBeHidden()
  }
}

test('checking a copy from a long draft keeps its source in view and retries the original request', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const id = await createDocument(page)
  const lines = Array.from({ length: 54 }, (_, i) => '第' + (i + 1) + '站 · 沿河书店，走访后整理读者的来信。')
  await editor(page).click()
  await page.keyboard.insertText(lines.join('\n'))
  await expect(saved(page)).toHaveText('所有修改已保存')
  const endpoint = backend + '/api/doc/' + id + '/copy'
  const keys = []
  page.on('request', req => {
    if (req.url() === endpoint && req.method() === 'POST') keys.push(req.headers()['idempotency-key'])
  })
  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    await page.goto('/docs/' + id)
    await expect(saved(page)).toHaveText('所有修改已保存')
    const line = editor(page).getByText(lines[38], { exact: true })
    await line.evaluate(el => el.scrollIntoView({ block: 'center' }))
    await line.click()
    const top = (await line.boundingBox()).y
    const more = page.getByRole('button', { name: '更多文档操作' })
    const review = page.getByRole('button', { name: '查看待确认副本' })
    await more.press('Enter')
    await page.getByRole('menuitem', { name: '创建副本' }).press('Enter')
    const dialog = page.getByRole('dialog', { name: '创建独立副本' })
    const name = '沿河书店走访 ' + width
    await dialog.getByRole('textbox', { name: '副本文档标题' }).fill(name)
    keys.length = 0
    let copyId
    await page.route(endpoint, async route => {
      const response = await route.fetch()
      copyId = (await response.json()).data.id
      await route.abort('failed')
    }, { times: 1 })
    await dialog.getByRole('button', { name: '创建副本' }).press('Enter')
    await expect(dialog.getByRole('alert')).toContainText('副本创建结果未确认')
    await dialog.getByRole('button', { name: '稍后确认' }).press('Enter')
    await expect(more).toBeFocused()
    await expect(review).toBeInViewport({ ratio: 1 })
    expect(Math.abs((await line.boundingBox()).y - top)).toBeLessThan(2)
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    await expect(review).toBeFocused()
    await page.keyboard.press('Enter')
    const pending = page.getByRole('region', { name: '待确认的副本' })
    const confirm = pending.getByRole('button', { name: '确认原副本' })
    await expect(confirm).toBeFocused()
    await expect(confirm).toBeInViewport({ ratio: 1 })
    await expect(confirm).toHaveAccessibleDescription(new RegExp(name + '.*来源文档 #' + id))
    expect(keys).toHaveLength(1)
    await page.route(endpoint, route => route.fulfill({ status: 503, json: { code: 503, message: '暂时无法确认' } }), { times: 1 })
    await page.keyboard.press('Enter')
    await expect(pending.getByRole('listitem').getByRole('alert')).toBeInViewport({ ratio: 1 })
    await expect(confirm).toBeFocused()
    await expect(confirm).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(url => url.pathname === '/docs/' + copyId)
    await expect(editor(page)).toContainText(lines[38])
    expect(keys).toHaveLength(3)
    expect(keys[0]).toBeTruthy()
    expect(new Set(keys).size).toBe(1)
    await page.goto('/docs/' + id)
    await expect(saved(page)).toHaveText('所有修改已保存')
    await expect(review).toHaveCount(0)
  }
})

test('a personal template result stays in reach deep in a document, including after a lost response', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const id = await createDocument(page)
  const lines = Array.from({ length: 54 }, (_, i) => '第' + (i + 1) + '站 · 沿河书店，走访后整理读者的来信。')
  await editor(page).click()
  await page.keyboard.insertText(lines.join('\n'))
  await expect(saved(page)).toHaveText('所有修改已保存')
  const more = page.getByRole('button', { name: '更多文档操作' })
  const item = page.getByRole('menuitem', { name: '保存为个人模板', exact: true })
  const dialog = page.getByRole('dialog', { name: '保存为个人模板' })
  const submit = dialog.getByRole('button', { name: '保存模板' })
  async function save(name) {
    await more.press('Enter')
    await item.press('Enter')
    await dialog.getByRole('textbox', { name: '个人模板名称' }).fill(name)
    await submit.press('Enter')
  }
  let posts = 0
  page.on('request', req => {
    if (req.method() === 'POST' && req.url().endsWith('/api/personal-templates')) posts++
  })

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    await page.goto('/docs/' + id)
    await expect(saved(page)).toHaveText('所有修改已保存')
    const line = editor(page).getByText(/^第39站/)
    await line.evaluate(el => el.scrollIntoView({ block: 'center' }))
    await line.click()
    const top = (await line.boundingBox()).y
    await save('书店采访 ' + width)
    await expect(dialog).toBeHidden()
    await expect(more).toBeFocused()
    await expect(page.getByText(/已保存为个人模板，可以继续编辑/)).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Tab')
    await page.keyboard.press('Tab')
    const view = page.getByRole('button', { name: '查看我的模板' })
    await expect(view).toBeFocused()
    await expect(view).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Tab')
    const dismiss = page.getByRole('button', { name: '关闭模板保存提示' })
    await expect(dismiss).toBeFocused()
    await expect(dismiss).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Enter')
    await expect(more).toBeFocused()
    await expect(view).toBeHidden()
    await expect.poll(async () => Math.abs((await line.boundingBox()).y - top)).toBeLessThan(2)
    await line.click()
    const mark = '已核稿' + width
    await page.keyboard.insertText(mark)
    await expect(line).toContainText(mark)
    await expect(saved(page)).toHaveText('所有修改已保存')

    const name = '核对书店采访 ' + width
    const previousPosts = posts
    await page.route('**/api/personal-templates', async route => {
      const result = await route.fetch()
      expect((await result.json()).code).toBe(0)
      await route.abort('failed')
    }, { times: 1 })
    await save(name)
    await expect(dialog.getByRole('button', { name: '核对我的模板' })).toBeVisible()
    await expect(submit).toBeDisabled()
    await page.keyboard.press('Escape')
    await expect(more).toBeFocused()
    await expect(page.getByText(/模板保存结果未确认/)).toBeInViewport({ ratio: 1 })
    await more.press('Enter')
    await expect(item).toHaveAttribute('aria-disabled', 'true')
    await page.keyboard.press('Escape')
    const review = page.getByRole('button', { name: '核对我的模板' })
    await expect(review).toBeInViewport({ ratio: 1 })
    await review.press('Enter')
    await expect(page).toHaveURL(url => url.pathname === '/templates' &&
      url.searchParams.get('source') === 'personal' && url.searchParams.get('keyword') === name)
    await expect(page.getByText(name, { exact: true }).first()).toBeVisible()
    await expect(page.getByText('本次保存', { exact: true })).toHaveCount(0)
    expect(posts).toBe(previousPosts + 1)
  }
})

test('a confirmed personal template result focuses its exact row after a same-name save', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const headers = { Authorization: `Bearer ${token}` }
  const otherContent = '另一篇来源记录展览布置'
  const imported = await request.post(`${backend}/api/doc/import`, {
    headers: { ...headers, 'Idempotency-Key': randomUUID() },
    multipart: {
      file: { name: '展览布置.txt', mimeType: 'text/plain', buffer: Buffer.from(otherContent + '\n') },
    },
  })
  const source = await imported.json()
  expect(source.code).toBe(0)
  const more = page.getByRole('button', { name: '更多文档操作' })
  const saveDialog = page.getByRole('dialog', { name: '保存为个人模板' })
  const list = page.getByRole('region', { name: '个人模板列表' })

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    await page.goto('/home')
    await createDocument(page)
    const originalContent = '这篇来源记录书店采访 ' + width
    const name = '走访整理 ' + width
    await append(page, originalContent)

    await more.press('Enter')
    await page.getByRole('menuitem', { name: '保存为个人模板', exact: true }).press('Enter')
    await saveDialog.getByRole('textbox', { name: '个人模板名称' }).fill(name)
    const submit = saveDialog.getByRole('button', { name: '保存模板' })
    await expect(submit).toBeEnabled()
    const savedResponse = page.waitForResponse(response =>
      response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/personal-templates')
    await submit.press('Enter')
    const first = await (await savedResponse).json()
    expect(first.code).toBe(0)
    const savedId = first.data.id
    expect(savedId).toBeGreaterThan(0)
    await expect(saveDialog).toBeHidden()

    const newerResponse = await request.post(`${backend}/api/personal-templates`, {
      headers, data: { docId: source.data.id, name, description: '', category: 'collaboration' },
    })
    const newer = await newerResponse.json()
    expect(newer.code).toBe(0)
    expect(newer.data.id).toBeGreaterThan(savedId)

    await page.getByRole('button', { name: '查看我的模板' }).press('Enter')
    await expect(page).toHaveURL(url => url.pathname === '/templates' &&
      url.searchParams.get('source') === 'personal' && url.searchParams.get('keyword') === name)
    await expect(list.getByText(/^模板 #\d+$/)).toHaveText([`模板 #${newer.data.id}`, `模板 #${savedId}`])
    const target = page.getByRole('button', { name: `预览并使用「${name}」（模板 #${savedId}）`, exact: true })
    const row = list.locator('.ant-list-item').filter({ has: target })
    await expect(list.getByText('本次保存', { exact: true })).toHaveCount(1)
    await expect(row.getByText('本次保存', { exact: true })).toBeVisible()
    await expect(target).toHaveAccessibleDescription('本次保存')
    await expect(target).toBeFocused()
    await expect(row).toBeInViewport({ ratio: 1 })
    await expect.poll(() => row.evaluate(element =>
      element.getBoundingClientRect().top >= (document.querySelector('.workspace-header')?.getBoundingClientRect().bottom ?? 0))).toBe(true)

    await page.keyboard.press('Enter')
    const preview = page.getByRole('dialog', { name: '使用模板：' + name })
    await expect(preview.getByText(`模板 #${savedId}`, { exact: true })).toBeVisible()
    await expect(preview.getByText(originalContent, { exact: true })).toBeVisible()
    await expect(preview.getByText(otherContent, { exact: true })).toHaveCount(0)
    await preview.getByRole('textbox', { name: '个人模板新文档标题' }).press('Escape')
    await expect(target).toBeFocused()

    const removed = await request.delete(`${backend}/api/personal-templates/${savedId}?expectedVersion=1`, { headers })
    expect((await removed.json()).code).toBe(0)
    await page.reload()
    const lookup = page.getByRole('button', { name: `按编号查看模板 #${savedId}` })
    await expect(lookup).toBeFocused()
    await expect(list.getByText('本次保存', { exact: true })).toHaveCount(0)
    await expect(list.getByText(/^模板 #\d+$/)).toHaveText([`模板 #${newer.data.id}`])
    await page.keyboard.press('Enter')
    await expect(preview.getByRole('alert')).toContainText('找不到这份模板')
    await expect(preview.getByRole('button', { name: '创建文档' })).toHaveCount(0)
  }
})

test('editor tools load on demand and preserve focus for menu and print shortcuts', async ({ page, request }, info) => {
  await login(page, await createAccount(request))
  await test.step('wait, cancel and recover within the current document', async () => {
    await verifyDeferredEditorTools(page, await createDocument(page), info)
  })
  await page.goto('/home')
  const id = await createDocument(page)
  await append(page, '核对工作坊清单')
  const tools = page.getByRole('button', { name: '更多文档操作' })
  async function open(name, title) {
    await tools.press('Enter')
    await page.getByRole('menuitem', { name, exact: true }).press('Enter')
    const dialog = page.getByRole('dialog', { name: title, exact: true })
    await expect(dialog).toBeVisible()
    return dialog
  }

  for (const [width, height] of [[1280, 850], [320, 480]]) {
    await page.setViewportSize({ width, height })
    await tools.press('Enter')
    const menu = page.getByRole('menu')
    const outline = menu.getByRole('menuitem', { name: '文档目录' })
    const guide = menu.getByRole('menuitem', { name: '使用指南' })
    await expect(outline).toBeFocused()
    await expect(menu).toBeInViewport({ ratio: 1 })
    if (width === 320) {
      const pageScroll = await page.evaluate(() => window.scrollY)
      await menu.hover()
      await page.mouse.wheel(0, 800)
      await expect(guide).toBeInViewport({ ratio: 1 })
      expect(await page.evaluate(() => window.scrollY)).toBe(pageScroll)
      expect(await menu.evaluate(element => element.scrollTop)).toBeGreaterThan(0)
      await page.keyboard.press('End')
      await expect(guide).toBeFocused()
      await page.keyboard.press('Home')
      await expect(outline).toBeFocused()
      await expect(outline).toBeInViewport({ ratio: 1 })
    }
    await page.keyboard.press('End')
    await expect(guide).toBeFocused()
    await expect(guide).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('Enter')
    const userGuide = page.getByRole('dialog', { name: 'CoPage 使用指南' })
    await expect(userGuide).toBeVisible()
    await userGuide.getByRole('button', { name: '继续当前操作' }).press('Enter')
    await expect(userGuide).toBeHidden()
    await expect(tools).toBeFocused()

    for (const [name, title] of [['导出文档', '导出文档'], ['创建副本', '创建独立副本'],
      ['打印 / PDF', '打印 / 另存为 PDF'], ['保存为个人模板', '保存为个人模板']]) {
      const dialog = await open(name, title)
      await page.keyboard.press('Escape')
      await expect(dialog).toBeHidden()
      await expect(tools).toBeFocused()
    }

    const exporting = await open('导出文档', '导出文档')
    let finishRequest
    const pending = new Promise(resolve => { finishRequest = resolve })
    await page.route(url => url.pathname === `/api/doc/${id}/export`, async route => {
      await pending
      await route.fulfill({ status: 503, json: { code: 503, message: '导出暂时不可用' } })
    }, { times: 1 })
    const close = exporting.getByRole('button', { name: /^关\s*闭$/ })
    try {
      await exporting.getByRole('button', { name: '下载副本' }).press('Enter')
      await expect(close).toBeDisabled()
      await page.keyboard.press('Escape')
      await expect(exporting).toBeVisible()
    } finally {
      finishRequest()
    }
    await expect(exporting.getByRole('alert')).toBeVisible()
    await close.press('Enter')
    await expect(exporting).toBeHidden()
    await expect(tools).toBeFocused()

    if (width === 320) {
      const template = await open('保存为个人模板', '保存为个人模板')
      await template.getByRole('textbox', { name: '个人模板名称' }).fill('工作坊输出验收 ' + fresh())
      await template.getByRole('button', { name: '保存模板' }).press('Enter')
      await expect(template).toBeHidden()
      await expect(tools).toBeFocused()
      await expect(page.getByText(/保存为个人模板，可以继续编辑/)).toBeVisible()
    }

    await editor(page).click()
    await page.keyboard.press('Home')
    await page.keyboard.press('Shift+ArrowRight')
    await page.keyboard.press('Control+p')
    const print = page.getByRole('dialog', { name: '打印 / 另存为 PDF' })
    await expect(print).toBeVisible()
    await print.getByRole('button', { name: /^关\s*闭$/ }).press('Enter')
    await expect(print).toBeHidden()
    await expect(editor(page)).toBeFocused()
    await expect.poll(() => page.evaluate(() => document.getSelection()?.toString())).toBe('核')
  }
})

const checkerImageBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAqklEQVR4nO3XsQlCQRAA0dnpxQosxXYMjezJEj72YgU2oJHBOXAvXDY4OFiYeT3vfHK+nT/Oj+vxV/sSJ3ESJ3ESJ3ESN6fLI3Hvjy/7+R+QOImTOImTOImb3QOLSZzESZzESZzEze6BxSRO4iRO4iRO4mb3wGISJ3ESJ3ESJ3Gze2AxiZM4iZM4iZO42T2wmMRJnMRJnMRJ3OweWEziJE7iJE7iXP2AX70Bq9JieVC1JQMAAAAASUVORK5CYII='

async function uploadCheckerImage(request, headers) {
  const checker = Buffer.from(checkerImageBase64, 'base64')
  const upload = await request.post(`${backend}/api/upload/image`, {
    headers, multipart: { file: { name: 'checker.png', mimeType: 'image/png', buffer: checker } },
  })
  expect(upload.status()).toBe(200)
  const result = await upload.json()
  expect(result.code).toBe(0)
  return result.data.url
}

async function createImageDescriptionFixture(page, request) {
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const headers = { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() }
  const image = await uploadCheckerImage(request, headers)
  const source = {
    format: 'copage', version: 1, title: '读书节图文记录', content: { ops: [
      { insert: '图一：现场记录\n' }, { insert: { image }, attributes: { alt: '第一张原说明' } },
      { insert: '\n图二：资料归档\n' }, { insert: { image }, attributes: { alt: '第二张原说明' } }, { insert: '\n' },
    ] },
  }
  const imported = await request.post(`${backend}/api/doc/import`, { headers, multipart: {
    file: { name: 'images.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(source)) },
  } })
  const result = await imported.json()
  expect(result.code).toBe(0)
  return result.data.id
}

async function importIllustratedDocument(page, request, { chapter = false } = {}) {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const headers = { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() }
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 240
    canvas.height = 1100
    canvas.getContext('2d').fillRect(0, 0, canvas.width, canvas.height)
    return canvas.toDataURL().split(',')[1]
  })
  const upload = await request.post(backend + '/api/upload/image', { headers, multipart: {
    file: { name: 'chart.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') },
  } })
  const image = (await upload.json()).data.url
  const source = { format: 'copage', version: 1, title: '河岸书店走访', content: { ops: [
    { insert: '上篇 · 走访记录\n沿河走访了十家独立书店。\n' },
    { insert: { image }, attributes: { alt: '书店走访图表' } },
    { insert: '\n采访结语' }, chapter ? { insert: '\n', attributes: { header: 2 } } : { insert: '\n' },
    { insert: '街角的旧书店，依然为晚归的人留着灯。\n下次回访时，带上读者的来信。\n' },
  ] } }
  const imported = await request.post(backend + '/api/doc/import', { headers, multipart: {
    file: { name: 'chart.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(source)) },
  } })
  return (await imported.json()).data.id
}

async function waitForChart(picture) {
  await expect(picture).toHaveJSProperty('naturalHeight', 1100)
  await picture.evaluate(img => img.decode().then(() => new Promise(resolve =>
    requestAnimationFrame(() => requestAnimationFrame(() => resolve())))))
}

test('a search hit stays readable after a late image without changing the find selection or overriding a scroll', async ({ page, request }) => {
  await importIllustratedDocument(page, request)
  const marker = '采访结语'
  const locate = page.getByRole('link', { name: '在正文中定位：河岸书店走访', exact: true })
  const query = page.getByRole('textbox', { name: '查找本文文字' })
  const hit = editor(page).getByText(marker, { exact: true })
  const picture = editor(page).locator('img')
  const selection = () => query.evaluate(input => [input.selectionStart, input.selectionEnd])
  await expect(async () => {
    await page.goto('/search?' + new URLSearchParams({ q: marker }))
    await expect(locate).toBeVisible({ timeout: 1500 })
  }).toPass({ timeout: 30000, intervals: [500, 1000, 2000] })
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 850 })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    for (const takeOver of [false, true]) {
      const hold = Promise.withResolvers()
      await page.route(url => url.pathname.includes('/images/'), async route => {
        await hold.promise
        await route.continue()
      }, { times: 1 })
      try {
        await locate.press('Enter')
        await expect(query).toBeFocused()
        await expect(page.locator('.document-find-count')).toHaveText('1 / 1')
        await expect(picture).toHaveJSProperty('naturalHeight', 0)
        await expect(hit).toBeInViewport({ ratio: 1 })
        if (takeOver) {
          await page.mouse.move(150, 350)
          await page.mouse.wheel(0, -400)
          await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
        } else {
          await expect.poll(selection).toEqual([0, marker.length])
        }
      } finally { hold.resolve() }
      await waitForChart(picture)
      await expect(query).toBeFocused()
      if (takeOver) {
        expect(await page.evaluate(() => scrollY)).toBe(0)
        await query.press('Enter')
      } else {
        expect(await selection()).toEqual([0, marker.length])
        await expect(editor(page).getByText('下次回访时，带上读者的来信。')).toBeInViewport({ ratio: 1 })
      }
      await expect(hit).toBeInViewport({ ratio: 1 })
      const panel = await page.locator('[data-document-find-panel]').boundingBox()
      expect((await hit.boundingBox()).y).toBeGreaterThan(panel.y + panel.height)
      await page.getByRole('button', { name: '返回搜索结果' }).press('Enter')
      await expect(locate).toBeFocused()
    }
  }
})

test('a shared chapter stays visible across image loading and sync until the reader navigates', async ({ page, browser, request }) => {
  const id = await importIllustratedDocument(page, request, { chapter: true })
  await page.goto('/docs/' + id)
  await expect(saved(page)).toHaveText('所有修改已保存')
  await page.getByRole('button', { name: '分享链接' }).press('Enter')
  const share = page.getByRole('dialog', { name: '分享文档链接' })
  await share.getByLabel('分享范围').selectOption({ label: '采访结语' })
  const field = share.getByRole('textbox', { name: '文档分享链接' })
  await expect(field).toHaveValue(/#section=/)
  const address = await field.inputValue()
  const account = await createAccount(request)
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const grant = await request.post(backend + '/api/doc/' + id + '/collaborators', {
    headers: { Authorization: 'Bearer ' + token }, data: { username: account.username, permission: 1 },
  })
  expect((await grant.json()).code).toBe(0)
  const reader = await browser.newPage()
  try {
    await login(reader, account)
    const heading = editor(reader).getByRole('heading', { name: '采访结语' })
    const picture = editor(reader).locator('img')
    let sync
    await reader.routeWebSocket('**/ws/collab', socket => {
      const gate = sync
      socket.connectToServer().onMessage(async frame => {
        if (JSON.parse(frame).type === 'sync') await gate.promise
        socket.send(frame)
      })
    })
    for (const width of [1280, 320]) {
      await reader.setViewportSize({ width, height: width === 320 ? 640 : 850 })
      await reader.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
      for (const takeOver of [false, true]) {
        await reader.goto('/home')
        sync = Promise.withResolvers()
        const image = Promise.withResolvers()
        await reader.route(url => url.pathname.includes('/images/'), async route => {
          await image.promise
          await route.continue()
        }, { times: 1 })
        try {
          await reader.goto(address)
          await expect(heading).toBeFocused()
          await expect(heading).toBeInViewport({ ratio: 1 })
          await expect(picture).toHaveJSProperty('naturalHeight', 0)
          if (takeOver) {
            await reader.keyboard.press('Control+Home')
            await expect.poll(() => reader.evaluate(() => scrollY)).toBe(0)
          }
          if (width === 1280 && !takeOver) {
            image.resolve()
            await waitForChart(picture)
            await expect(heading).toBeInViewport({ ratio: 1 })
          }
          sync.resolve()
          await expect(saved(reader)).toHaveText('只读 · 内容已同步')
          image.resolve()
          await waitForChart(picture)
          if (takeOver) expect(await reader.evaluate(() => scrollY)).toBe(0)
          else {
            await expect(heading).toBeInViewport({ ratio: 1 })
            await expect(heading).toBeFocused()
          }
        } finally {
          sync.resolve()
          image.resolve()
        }
      }
    }
  } finally { await reader.close() }
})

test('resuming an illustrated document follows a late image until the reader takes over', async ({ page, request }) => {
  const id = await importIllustratedDocument(page, request)
  const row = page.locator(`a[data-document-id="${id}"]`)
  const picture = editor(page).locator('img')
  const ending = editor(page).getByText('采访结语', { exact: true })
  const imageRequest = url => url.pathname.includes('/images/')
  let reads = 0
  page.on('request', req => { if (imageRequest(new URL(req.url())) && req.method() === 'GET') reads++ })
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 850 })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    await page.goto('/home')
    await row.press('Enter')
    await expect(saved(page)).toHaveText('所有修改已保存')
    await expect(picture).toHaveJSProperty('naturalHeight', 1100)
    for (const takeOver of [false, true]) {
      await ending.evaluate(line => line.scrollIntoView({ block: 'center', behavior: 'instant' }))
      await expect(ending).toBeInViewport({ ratio: 1 })
      const top = (await ending.boundingBox()).y
      if (width === 320) await page.goBack()
      else await page.getByRole('button', { name: '返回工作台' }).press('Enter')
      await expect(row).toBeFocused()
      const previousReads = reads
      const hold = Promise.withResolvers()
      await page.route(imageRequest, async route => {
        await hold.promise
        await route.continue()
      }, { times: 1 })
      try {
        await row.press('Enter')
        await expect(saved(page)).toHaveText('所有修改已保存')
        await expect(picture).toHaveJSProperty('naturalHeight', 0)
        if (takeOver) {
          await page.keyboard.press('Control+Home')
          await expect.poll(() => page.evaluate(() => scrollY)).toBe(0)
        }
      } finally { hold.resolve() }
      await waitForChart(picture)
      expect(reads).toBe(previousReads + 1)
      if (takeOver) expect(await page.evaluate(() => scrollY)).toBe(0)
      else expect(Math.abs((await ending.boundingBox()).y - top)).toBeLessThan(8)
    }
  }
})

test('retrying a failed body image preserves writing and restores every reference without reloading', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const body = editor(page)
  const retry = page.getByRole('button', { name: '重试图片' })
  const widths = () => body.locator('img').evaluateAll(nodes => nodes.map(node => node.naturalWidth))
  const selected = () => page.evaluate(() => window.getSelection().toString())
  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    const id = await createImageDescriptionFixture(page, request)
    const held = Promise.withResolvers()
    let calls = 0
    const route = url => url.pathname.includes('/images/')
    await page.route(route, async req => {
      const attempt = ++calls
      if (attempt === 2) await held.promise
      if (attempt === 1) return req.fulfill({ status: 503, body: 'unavailable' })
      if (attempt === 2) return req.fulfill({
        contentType: 'image/png', body: Buffer.from(checkerImageBase64, 'base64').subarray(0, 12),
      })
      await req.continue()
    })
    await page.goto('/docs/' + id)
    await expect(saved(page)).toHaveText('所有修改已保存')
    await expect(retry).toBeVisible()
    await body.press('Control+End')
    await page.keyboard.insertText('校对记录')
    await expect(saved(page)).toHaveText('所有修改已保存')
    expect(await widths()).toEqual([0, 0])
    expect(calls).toBe(1)
    await page.keyboard.press('Shift+Home')
    expect(await selected()).toBe('校对记录')
    await retry.press('Enter')
    try {
      await expect(retry).toHaveAttribute('aria-busy', 'true')
      await expect.poll(() => calls).toBe(2)
      await page.keyboard.press('Enter')
      await expect(retry).toBeFocused()
    } finally {
      held.resolve()
    }
    await expect(retry).toBeEnabled()
    await expect(retry).toBeFocused()
    if (width === 320) {
      await body.press('Control+End')
      await page.keyboard.press('Shift+Home')
      await retry.click()
    } else {
      await page.keyboard.press('Enter')
    }
    await expect.poll(widths).toEqual([64, 64])
    expect(calls).toBe(3)
    await expect(retry).toHaveCount(0)
    await expect(body).toBeFocused()
    expect(await selected()).toBe('校对记录')
    await expect(saved(page)).toHaveText('所有修改已保存')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    await page.unroute(route)
    await page.reload()
    await expect(body).toContainText('校对记录')
    await expect.poll(widths).toEqual([64, 64])
  }
})

test('cutting an illustrated line keeps the private image, description and size after paste and reload', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const headers = { Authorization: 'Bearer ' + token }
  const body = editor(page)
  const images = body.locator('img')
  const copy = type => body.evaluate((root, type) => {
    const clipboardData = new DataTransfer()
    root.dispatchEvent(new ClipboardEvent(type, { clipboardData, bubbles: true, cancelable: true }))
    return { html: clipboardData.getData('text/html'), text: clipboardData.getData('text/plain') }
  }, type)
  const paste = data => body.evaluate((root, { html, text }) => {
    const clipboardData = new DataTransfer()
    clipboardData.setData('text/html', html)
    clipboardData.setData('text/plain', text)
    root.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }))
  }, data)
  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    const image = await uploadCheckerImage(request, headers)
    const alt = '彩色样张「A & B」'
    const source = { format: 'copage', version: 1, title: '校刊插图排版', content: { ops: [
      { insert: '图一 ' }, { insert: { image }, attributes: { alt, width: '64' } }, { insert: ' 校样\n在这里放图\n' },
    ] } }
    const response = await request.post(backend + '/api/doc/import', {
      headers: { ...headers, 'Idempotency-Key': randomUUID() },
      multipart: { file: { name: 'story.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(source)) } },
    })
    const { data } = await response.json()
    const unexpected = []
    const track = req => {
      if (req.url() === image || new URL(req.url()).pathname === '/api/upload/image') unexpected.push(req.method())
    }
    page.on('request', track)
    await page.goto('/docs/' + data.id)
    await expect(saved(page)).toHaveText('所有修改已保存')
    await expect.poll(() => images.evaluate(node => node.naturalWidth)).toBe(64)
    await body.press('Control+Home')
    await page.keyboard.press('Shift+End')
    const line = await copy('cut')
    expect(line.html).toContain(image)
    expect(line.html).not.toMatch(/blob:|data-copage-image/)
    await expect(images).toHaveCount(0)
    await expect(saved(page)).toHaveText('所有修改已保存')
    await body.press('Control+End')
    await page.keyboard.press('Enter')
    await paste(line)
    await expect(images).toHaveCount(1)
    await expect(images).toHaveAttribute('alt', alt)
    await expect(images).toHaveAttribute('width', '64')
    await expect(saved(page)).toHaveText('所有修改已保存')
    await page.reload()
    await expect(saved(page)).toHaveText('所有修改已保存')
    await expect(body.locator('p').last()).toContainText('图一')
    await expect(body.locator('p').last()).toContainText('校样')
    await expect(images).toHaveAttribute('data-copage-image', image)
    await expect.poll(() => images.evaluate(node => node.naturalWidth)).toBe(64)
    await body.press('Control+End')
    await page.keyboard.press('Home')
    for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight')
    await page.keyboard.press('Shift+ArrowRight')
    const picture = await copy('copy')
    expect(picture.text).toBe('')
    expect(picture.html).toContain(image)
    await body.press('Control+End')
    await paste(picture)
    await expect(images).toHaveCount(2)
    await expect(images.last()).toHaveAttribute('alt', alt)
    await expect(saved(page)).toHaveText('所有修改已保存')
    await paste({ html: '<img src="blob:https://example.invalid/other">', text: '' })
    await expect(body).toContainText('图片无法粘贴')
    await expect(images).toHaveCount(2)
    expect(unexpected).toEqual([])
    page.off('request', track)
  }
})

test('image descriptions keep separate drafts while switching and confirm before discarding them', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const dialog = page.getByRole('dialog', { name: '图片说明' })
  const choice = dialog.getByRole('combobox', { name: '选择本文图片' })
  const input = dialog.getByRole('textbox', { name: '图片内容说明' })
  const save = dialog.getByRole('button', { name: '保存说明' })
  const close = dialog.getByRole('button', { name: /^关\s*闭$/ })
  const keep = dialog.getByRole('button', { name: '继续编辑' })
  const discard = dialog.getByRole('button', { name: '放弃并关闭' })
  const first = '志愿者在签到桌旁核对名册'
  const second = '归档袋按日期和场次排列'

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    const id = await createImageDescriptionFixture(page, request)
    await page.goto('/docs/' + id)
    await expect(saved(page)).toHaveText('所有修改已保存')
    await tool(page, '图片说明')
    await expect(input).toHaveValue('第一张原说明')
    await input.fill(first)
    await choice.selectOption({ index: 1 })
    await expect(input).toHaveValue('第二张原说明')
    await input.fill(second)
    await choice.selectOption({ index: 0 })
    await expect(input).toHaveValue(first)
    await expect(choice.getByRole('option', { name: /未保存说明/ })).toHaveCount(2)
    await expect(dialog.getByText('未保存说明 · 2 张')).toBeVisible()
    await expect(dialog.locator('.document-image-preview img')).toHaveJSProperty('naturalWidth', 64)
    await save.press('Enter')
    const images = editor(page).locator('img')
    await expect(images.nth(0)).toHaveAttribute('alt', first)
    await expect(images.nth(1)).toHaveAttribute('alt', '第二张原说明')

    await choice.selectOption({ index: 1 })
    await expect(input).toHaveValue(second)
    await expect(dialog.getByText('未保存说明 · 1 张')).toBeVisible()
    await input.press('Escape')
    await expect(keep).toBeFocused()
    await expect(dialog.getByText('关闭会放弃 1 张图片的未保存说明。')).toBeVisible()
    await expect(discard).toBeInViewport({ ratio: 1 })
    await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
    await page.keyboard.press('Escape')
    await expect(input).toBeFocused()
    await expect(input).toHaveValue(second)
    await expect(save).toBeEnabled()
    await save.press('Enter')
    await expect(images.nth(1)).toHaveAttribute('alt', second)
    await expect(saved(page)).toHaveText('所有修改已保存')
    await close.press('Enter')
    await expect(dialog).toBeHidden()
    await expect(page.getByRole('button', { name: '更多文档操作' })).toBeFocused()
    await page.reload()
    await expect(images.nth(0)).toHaveAttribute('alt', first)
    await expect(images.nth(1)).toHaveAttribute('alt', second)

    await tool(page, '图片说明')
    await input.fill('准备放弃的临时文字')
    await close.press('Enter')
    await expect(keep).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(input).toHaveValue('准备放弃的临时文字')
    await close.press('Enter')
    await discard.press('Enter')
    await expect(dialog).toBeHidden()
    await tool(page, '图片说明')
    await expect(input).toHaveValue(first)
  }

  await page.goto('/docs')
  await createDocument(page)
  await tool(page, '图片说明')
  await expect(dialog.getByText(/本文暂时没有图片/)).toBeVisible()
  await expect(save).toBeDisabled()
})

test('an image description draft survives image preview failure and keyboard retry', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const dialog = page.getByRole('dialog', { name: '图片说明' })
  const choice = dialog.getByRole('combobox', { name: '选择本文图片' })
  const input = dialog.getByRole('textbox', { name: '图片内容说明' })
  const save = dialog.getByRole('button', { name: '保存说明' })
  const preview = dialog.locator('.document-image-preview')
  const status = preview.getByRole('status')
  const retry = preview.getByRole('button', { name: '重试预览' })
  const draft = '待保存说明：签到后领取阅读手册'

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    const id = await createImageDescriptionFixture(page, request)
    await page.goto('/docs/' + id)
    await expect(saved(page)).toHaveText('所有修改已保存')
    const pictures = editor(page).locator('img')
    await expect(pictures.first()).toHaveJSProperty('naturalWidth', 64)
    const failedRead = Promise.withResolvers()
    const recoveredRead = Promise.withResolvers()
    let reads = 0
    const imageRoute = '**/api/images/**'
    const handleImage = async route => {
      reads++
      if (reads === 1) {
        await failedRead.promise
        await route.fulfill({ status: 503, contentType: 'application/json', body: '{}' })
      } else {
        await recoveredRead.promise
        await route.continue()
      }
    }

    await page.route(imageRoute, handleImage)
    try {
      await tool(page, '图片说明')
      await expect.poll(() => reads).toBe(1)
      await expect(status).toHaveText('正在加载图片预览…')
      await expect(preview.locator('img')).toBeHidden()
      await input.fill(draft)
      await expect(save).toBeEnabled()
      failedRead.resolve()
      await expect(status).toHaveText('图片预览未能加载，说明仍保留。')
      await expect(input).toBeFocused()
      await expect(input).toHaveValue(draft)
      await retry.scrollIntoViewIfNeeded()
      await expect(retry).toBeInViewport({ ratio: 1 })
      await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
      await choice.focus()
      await page.keyboard.press('Tab')
      await expect(retry).toBeFocused()
      await page.keyboard.press('Enter')
      await expect.poll(() => reads).toBe(2)
      await expect(retry).toBeFocused()
      await expect(retry).toHaveAttribute('aria-disabled', 'true')
      await expect(status).toHaveText('正在加载图片预览…')
      await page.keyboard.press('Enter')
      if (width === 320) {
        await page.keyboard.press('Tab')
        await expect(input).toBeFocused()
      }
      recoveredRead.resolve()
      await expect(preview.locator('img')).toHaveJSProperty('naturalWidth', 64)
      await expect(preview.locator('img')).toBeVisible()
      await expect(status).toHaveText('图片预览已重新加载。')
      await expect(width === 320 ? input : status).toBeFocused()
      await expect(retry).toBeHidden()
      await expect(input).toHaveValue(draft)
      expect(reads).toBe(2)
      if (width === 1280) {
        await page.keyboard.press('Tab')
        await expect(input).toBeFocused()
      }
    } finally {
      failedRead.resolve()
      recoveredRead.resolve()
      await page.unroute(imageRoute, handleImage)
    }

    await choice.selectOption({ index: 1 })
    await expect(input).toHaveValue('第二张原说明')
    await expect(preview.locator('img')).toBeVisible()
    await expect(status).toHaveCount(0)
    await choice.selectOption({ index: 0 })
    await expect(input).toHaveValue(draft)
    await expect(pictures.first()).toHaveAttribute('alt', '第一张原说明')
    await save.press('Enter')
    await expect(pictures.first()).toHaveAttribute('alt', draft)
    await expect(saved(page)).toHaveText('所有修改已保存')
    await page.reload()
    await expect(pictures.first()).toHaveAttribute('alt', draft)
    await expect(pictures.nth(1)).toHaveAttribute('alt', '第二张原说明')
  }
})

test('held image descriptions survive remote changes and removal without writing to the other image', async ({ page, browser, request }) => {
  const author = await createAccount(request)
  const teammate = await createAccount(request)
  await login(page, author)
  const id = await createImageDescriptionFixture(page, request)
  await grantEditor(page, request, id, teammate.username)
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('/docs/' + id)
  await expect(saved(page)).toHaveText('所有修改已保存')
  await tool(page, '图片说明')
  const dialog = page.getByRole('dialog', { name: '图片说明' })
  const choice = dialog.getByRole('combobox', { name: '选择本文图片' })
  const input = dialog.getByRole('textbox', { name: '图片内容说明' })
  const save = dialog.getByRole('button', { name: '保存说明' })
  await input.fill('我对第一张的说明草稿')
  await choice.selectOption({ index: 1 })
  await input.fill('还需保留第二张的文字')

  const context = await browser.newContext()
  try {
    const peer = await context.newPage()
    await login(peer, teammate)
    await peer.goto('/docs/' + id)
    await expect(saved(peer)).toHaveText('所有修改已保存')
    await tool(peer, '图片说明')
    const peerDialog = peer.getByRole('dialog', { name: '图片说明' })
    await peerDialog.getByRole('textbox', { name: '图片内容说明' }).fill('同伴刚保存的说明')
    await peerDialog.getByRole('button', { name: '保存说明' }).press('Enter')
    await expect(editor(page).locator('img').first()).toHaveAttribute('alt', '同伴刚保存的说明')
    await choice.selectOption({ index: 0 })
    await expect(input).toHaveValue('我对第一张的说明草稿')
    await expect(dialog.getByText('说明已更新，当前输入保留。', { exact: true })).toBeVisible()
    await expect(save).toBeDisabled()
    await dialog.getByRole('button', { name: '读取最新说明' }).press('Enter')
    await expect(input).toHaveValue('同伴刚保存的说明')

    await peerDialog.getByRole('button', { name: /^关\s*闭$/ }).press('Enter')
    await editor(peer).click()
    await peer.keyboard.press('Control+End')
    await peer.keyboard.press('Backspace')
    await expect(editor(peer).locator('img')).toHaveCount(1)
    await expect(saved(peer)).toHaveText('所有修改已保存')
    const removed = choice.getByRole('option', { name: /已移除图片/ })
    await expect(removed).toHaveCount(1)
    await choice.selectOption(await removed.getAttribute('value'))
    await expect(input).toHaveValue('还需保留第二张的文字')
    await expect(dialog.getByText(/图片已被移除或替换，当前输入保留/)).toBeVisible()
    await expect(save).toBeDisabled()
    await expect(editor(page).locator('img')).toHaveCount(1)
    await expect(editor(page).locator('img').first()).toHaveAttribute('alt', '同伴刚保存的说明')
  } finally {
    await context.close()
  }
})

test('print preview follows the active image node and recovers from a failed image read', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const headers = { Authorization: 'Bearer ' + token }
  const imageUrl = await uploadCheckerImage(request, headers)
  const source = {
    format: 'copage', version: 1, title: 'Print image fixture',
    content: { ops: [{ insert: 'Saved content\n' }, { insert: { image: imageUrl } }, { insert: '\n' }] },
  }
  const imported = await request.post(`${backend}/api/doc/import`, {
    headers, multipart: {
      file: { name: 'print.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(source)) },
    },
  })
  expect(imported.status()).toBe(200)
  const documentId = (await imported.json()).data.id
  const dialog = page.getByRole('dialog', { name: '打印 / 另存为 PDF' })
  const image = dialog.locator('.document-print-sheet .ql-editor img')
  const print = dialog.getByRole('button', { name: '打开打印窗口' })
  const refresh = dialog.getByRole('button', { name: '刷新预览' })

  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 850 })
    await page.goto(`/docs/${documentId}`)
    await expect(saved(page)).toHaveText('所有修改已保存')
    await expect(editor(page).locator('img')).toHaveJSProperty('naturalWidth', 64)

    let release
    const held = new Promise(resolve => { release = resolve })
    await page.route('**/api/images/**', async route => {
      await held
      await route.continue()
    }, { times: 1 })
    try {
      await tool(page, '打印 / PDF')
      await expect(dialog.getByText('正在加载打印图片…')).toBeVisible()
      await expect(print).toBeDisabled()
      // Preview initialization can replace an image after the print modal starts listening.
      await image.evaluate(node => node.replaceWith(node.cloneNode(true)))
    } finally {
      release()
    }
    await expect(image).toHaveJSProperty('naturalWidth', 64)
    await expect(print).toBeEnabled({ timeout: 4_000 })

    await page.route('**/api/images/**', route => route.fulfill({
      status: 503, json: { code: 503, message: '服务暂不可用' },
    }), { times: 1 })
    await refresh.press('Enter')
    const missing = dialog.getByRole('alert').filter({ hasText: '1 张图片未能加载' })
    await expect(missing).toBeVisible({ timeout: 4_000 })
    await expect(print).toBeDisabled()
    await missing.getByRole('checkbox').press('Space')
    await expect(print).toBeEnabled()

    await refresh.press('Enter')
    await expect(image).toHaveJSProperty('naturalWidth', 64)
    await expect(missing).toBeHidden()
    await expect(print).toBeEnabled({ timeout: 4_000 })
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
  }
})

test('print preview, real export download, and import into a separate document', async ({ page, request }, testInfo) => {
  await login(page, await createAccount(request))
  const original = await createDocument(page)
  const marker = 'Exported body ' + fresh()
  await append(page, marker)
  await tool(page, '打印 / PDF')
  const print = page.getByRole('dialog', { name: '打印 / 另存为 PDF' })
  await expect(print.getByRole('article', { name: '打印文档预览' })).toContainText(marker)
  await print.getByRole('button', { name: /^关\s*闭$/ }).click()
  await tool(page, '导出文档')
  const exportDialog = page.getByRole('dialog', { name: '导出文档' })
  const [download] = await Promise.all([
    page.waitForEvent('download'), exportDialog.getByRole('button', { name: '下载副本' }).click(),
  ])
  expect(download.suggestedFilename()).toMatch(/\.json$/)
  const file = testInfo.outputPath('copage-fixture.json')
  await download.saveAs(file)
  const exported = JSON.parse(await readFile(file, 'utf8'))
  expect(exported).toMatchObject({ format: 'copage', version: 1 })
  expect(JSON.stringify(exported.content)).toContain(marker)
  await exportDialog.getByRole('button', { name: /^关\s*闭$/ }).click()
  await page.getByRole('button', { name: '返回文档列表' }).click()
  await page.getByRole('button', { name: '导入文档' }).click()
  const importDialog = page.getByRole('dialog', { name: '导入为新文档' })
  await importDialog.getByLabel('选择文件').setInputFiles(file)
  const importedTitle = 'Imported fixture ' + fresh()
  await importDialog.getByRole('textbox', { name: '导入文档标题' }).fill(importedTitle)
  await importDialog.getByRole('button', { name: '导入文档' }).click()
  await expect(title(page)).toHaveText(importedTitle)
  expect(new URL(page.url()).pathname).not.toBe(`/docs/${original}`)
  await expect(editor(page)).toHaveText(marker)
  const importedId = new URL(page.url()).pathname.split('/').at(-1)
  const stateChecks = []
  page.on('request', req => {
    if (req.url() === backend + '/api/doc/' + importedId + '/state') stateChecks.push(req.url())
  })
  const back = page.getByRole('button', { name: '返回文档列表' })
  await back.press('Enter')
  await expect(page.getByRole('link', { name: importedTitle, exact: true })).toBeFocused()
  expect(stateChecks).toHaveLength(0)

  await page.emulateMedia({ reducedMotion: 'reduce' })
  const endpoint = url => url.pathname === '/api/doc/import'
  const importedText = '采访前核对场地和借用设备。'
  const titleInput = importDialog.getByRole('textbox', { name: '导入文档标题' })
  const submit = importDialog.getByRole('button', { name: '导入文档' })
  const review = page.locator('.document-creation-review')
  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.goto('/docs?' + new URLSearchParams({ scope: 'shared', keyword: '手稿' }))
    const from = page.url()
    const field = page.getByRole('textbox', { name: '按文档标题筛选' })
    const empty = page.getByText('没有匹配的标题，试试其他关键词')
    await expect(empty).toBeVisible()
    await field.fill('下一站')
    await page.getByRole('button', { name: '导入文档', exact: true }).press('Enter')
    await expect(importDialog).toBeVisible()
    const expectedTitle = `校刊采访整理 ${width}`
    await titleInput.fill(expectedTitle)
    const requests = []
    const onRequest = req => {
      if (endpoint(new URL(req.url()))) requests.push(req.headers()['idempotency-key'])
    }
    page.on('request', onRequest)
    const rejectImport = Promise.withResolvers()
    const retryImport = Promise.withResolvers()
    try {
      await titleInput.press('Enter')
      await expect(submit).toBeDisabled()
      expect(requests).toHaveLength(0)
      const chooser = importDialog.getByLabel('选择文件')
      await chooser.setInputFiles({ name: '校刊采访.txt', mimeType: 'text/plain', buffer: Buffer.from(importedText) })
      await titleInput.fill(expectedTitle)
      await page.route(endpoint, async route => {
        await rejectImport.promise
        await route.fulfill({ status: 400, json: { code: 400, message: '导入文件校验未通过' } })
      }, { times: 1 })
      await titleInput.press('Enter')
      const progress = importDialog.getByRole('status').filter({ hasText: '正在导入文档…' })
      await expect(progress).toBeInViewport({ ratio: 1 })
      await expect(titleInput).toBeFocused()
      await expect.poll(() => requests.length).toBe(1)
      const otherTab = await page.context().newPage()
      try {
        await otherTab.goto('/docs')
        await expect(otherTab.getByRole('region', { name: '待确认的创建' })).toContainText(expectedTitle)
        await expect(review).toHaveCount(0)
      } finally {
        await otherTab.close()
      }
      await page.keyboard.press('Enter')
      expect(requests).toHaveLength(1)
      await page.screenshot({ path: testInfo.outputPath(`import-pending-after-${width}.png`), animations: 'disabled' })
      rejectImport.resolve()
      await expect(importDialog.getByRole('alert')).toContainText('导入文件校验未通过')
      await expect(titleInput).toHaveValue(expectedTitle)
      await expect(titleInput).toBeFocused()
      await expect.poll(() => chooser.evaluate(input => input.files?.[0]?.name)).toBe('校刊采访.txt')

      let createdId
      await page.route(endpoint, async route => {
        const accepted = await route.fetch()
        expect(accepted.ok()).toBe(true)
        createdId = (await accepted.json()).data.id
        await route.fulfill({ status: 503, json: { code: 503, message: '导入回复暂未收到' } })
      }, { times: 1 })
      await page.keyboard.press('Enter')
      await expect(importDialog.getByText('原导入待确认')).toBeVisible()
      await expect(titleInput).toBeDisabled()
      await expect(review).toContainText(expectedTitle)
      await page.route(endpoint, async route => {
        await retryImport.promise
        await route.continue()
      }, { times: 1 })
      await importDialog.getByRole('button', { name: '重试原导入' }).press('Enter')
      await expect.poll(() => requests.length).toBe(3)
      await expect(review).toHaveCount(0)
      retryImport.resolve()
      await expect(page).toHaveURL(new RegExp(`/docs/${createdId}(?:\\?|$)`))
      await expect(title(page)).toHaveText(expectedTitle)
      await expect(editor(page)).toHaveText(importedText)
      expect(requests).toHaveLength(3)
      expect(requests[1]).toBeTruthy()
      expect(requests[2]).toBe(requests[1])
      if (width === 320) await page.goBack()
      else await back.press('Enter')
      await expect(page).toHaveURL(from)
      await expect(field).toHaveValue('下一站')
      await expect(empty).toBeVisible()
      const entry = page.getByRole('link', { name: '打开刚建的文档 #' + createdId })
      await expect(entry).toBeFocused()
      await expect(entry).toBeInViewport({ ratio: 1 })
      await expect(entry).toContainText(expectedTitle)
      await entry.press('Enter')
      await expect(page).toHaveURL(url => url.pathname === '/docs/' + createdId)
      await expect(editor(page)).toHaveText(importedText)
      expect(requests).toHaveLength(3)
    } finally {
      rejectImport.resolve()
      retryImport.resolve()
      page.off('request', onRequest)
      await page.unroute(endpoint)
    }
  }
})

test('link editing stays visible near the lower edge of a long document', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const writing = editor(page)
  const tooltip = page.locator('.ql-tooltip')
  const address = tooltip.getByRole('textbox', { name: '链接地址' })
  const preview = tooltip.getByRole('button', { name: '编辑链接' })
  const lines = Array.from({ length: 80 }, (_, i) => '走访第 ' + (i + 1) + ' 段。沿河岸向北。')
  const target = writing.locator('p').nth(39)
  const link = target.getByRole('link', { name: lines[39], exact: true })
  const url = 'https://example.com/library'
  const scrollPosition = () => page.evaluate(() => window.scrollY)
  const selection = () => page.evaluate(() => String(window.getSelection()))

  for (const [width, height] of [[1280, 850], [320, 640]]) {
    await page.setViewportSize({ width, height })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    await page.goto('/home')
    await createDocument(page)
    await writing.click()
    await writing.evaluate((_, text) => document.execCommand('insertText', false, text), lines.join('\n'))
    await expect(writing.locator('p')).toHaveCount(80)
    await expect(saved(page)).toHaveText('所有修改已保存')

    await target.evaluate(line => {
      line.scrollIntoView({ block: 'end', behavior: 'instant' })
      window.scrollBy({ top: 54, behavior: 'instant' })
    })
    await target.click({ position: { x: 96, y: 12 } })
    await page.keyboard.press('Home')
    await page.keyboard.press('Shift+End')
    await expect.poll(selection).toBe(lines[39])
    const row = await target.boundingBox()
    expect(height - row.y - row.height).toBeLessThan(80)
    const before = await scrollPosition()
    const assertPlacement = async (above = false) => {
      await expect(tooltip).toBeInViewport({ ratio: 1 })
      await expect.poll(() => target.evaluate((line, above) => {
        const box = document.querySelector('.ql-tooltip').getBoundingClientRect()
        const range = document.createRange()
        range.selectNodeContents(line)
        const row = range.getBoundingClientRect()
        const bars = document.querySelectorAll('.editor-topbar, .editor-status-row, .editor-format-controls')
        const visibleTop = Math.max(...Array.from(bars, bar => bar.getBoundingClientRect().bottom))
        return box.top >= visibleTop && row.top >= visibleTop && row.bottom <= window.innerHeight &&
          (box.bottom <= row.top + 1 || (!above && box.top >= row.bottom - 1))
      }, above)).toBe(true)
      expect(Math.abs(await scrollPosition() - before)).toBeLessThanOrEqual(2)
    }

    await page.keyboard.press('Control+k')
    await expect(address).toBeFocused()
    await assertPlacement()
    await address.fill('地址错了')
    await address.press('Enter')
    const error = tooltip.getByRole('alert')
    await expect(error).toContainText('请输入有效网址')
    await expect(error).toBeInViewport({ ratio: 1 })
    await expect(address).toBeFocused()
    await expect(address).toHaveValue('地址错了')
    await assertPlacement(true)
    await address.fill(url)
    await address.press('Enter')
    await expect(writing).toBeFocused()
    await expect.poll(selection).toBe(lines[39])
    await expect(link).toHaveAttribute('href', url)
    await expect(saved(page)).toHaveText('所有修改已保存')

    await page.keyboard.press('Home')
    await page.keyboard.press('ArrowRight')
    await expect(preview).toBeVisible()
    await assertPlacement()
    await page.keyboard.press('Tab')
    await expect(preview).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(address).toBeFocused()
    await expect(address).toHaveValue(url)
    await assertPlacement()
    await address.fill('https://example.com/unsaved')
    await address.press('Escape')
    await expect(tooltip).toBeHidden()
    await expect(writing).toBeFocused()
    expect(Math.abs(await scrollPosition() - before)).toBeLessThanOrEqual(2)
    await page.reload()
    await expect(link).toHaveAttribute('href', url)
  }
})

test('title retries stay compact, coalesce repeated Enter and respect a newer writing focus', async ({ page, request }) => {
  await login(page, await createAccount(request))
  const token = await page.evaluate(() => localStorage.getItem('collab-token'))
  const retry = page.getByRole('button', { name: '重试标题' })
  const message = page.getByText('标题暂未更新，请重试')
  const heading = page.getByRole('button', { name: '查看完整标题：河岸书店走访' })
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 850 })
    await page.emulateMedia({ reducedMotion: width === 320 ? 'reduce' : 'no-preference' })
    const created = await request.post(backend + '/api/doc', {
      headers: { Authorization: 'Bearer ' + token, 'Idempotency-Key': randomUUID() }, data: { title: '河岸书店走访' },
    })
    const id = (await created.json()).data.id
    const endpoint = '/api/doc/' + id + '/metadata'
    const failure = { status: 503, json: { code: 503, message: '标题暂时不可用' } }
    let reads = 0
    const first = Promise.withResolvers(), second = Promise.withResolvers()
    await page.route(url => url.pathname === endpoint, async route => {
      const attempt = ++reads
      if (attempt === 2) await first.promise
      if (attempt === 3) await second.promise
      if (attempt <= 2) await route.fulfill(failure)
      else await route.continue()
    })
    try {
      await page.goto('/docs/' + id)
      await expect(saved(page)).toHaveText('所有修改已保存')
      await expect(message).toBeVisible()
      expect((await message.boundingBox()).height).toBeLessThan(32)
      expect((await retry.boundingBox()).height).toBeGreaterThanOrEqual(44)
      await retry.press('Enter')
      await expect(retry).toHaveAttribute('aria-busy', 'true')
      await expect(page.getByText('正在更新标题…')).toBeVisible()
      await page.keyboard.press('Enter')
      await expect(retry).toBeFocused()
      first.resolve()
      await expect(message).toBeVisible()
      expect(reads).toBe(2)
      await expect(retry).toBeFocused()
      await page.keyboard.press('Enter')
      await expect(retry).toHaveAttribute('aria-busy', 'true')
      if (width === 320) {
        await editor(page).click()
        await page.keyboard.insertText('书店里最后一盏灯。')
        await expect(saved(page)).toHaveText('所有修改已保存')
      }
      second.resolve()
      await expect(retry).toBeHidden()
      await expect(width === 320 ? editor(page) : heading).toBeFocused()
      if (width === 320) await expect(editor(page)).toContainText('书店里最后一盏灯。')
      expect(reads).toBe(3)
      await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
    } finally {
      first.resolve()
      second.resolve()
    }
  }
})
