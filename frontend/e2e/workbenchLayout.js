import { randomUUID } from 'node:crypto'
import { expect } from '@playwright/test'

export const workbenchSampleTitles = ['春季选题索引', '访谈提纲 · 巷口书店', '给下一期的三份参考资料', '四月刊编辑会议纪要']

export async function verifyWorkbenchLayout({ page, request, token, testInfo }) {
  const backend = process.env.COPAGE_E2E_BACKEND_ORIGIN
  const recent = page.getByRole('region', { name: '最近文档', exact: true })
  const index = page.getByRole('complementary', { name: '资料索引' })
  const create = page.getByRole('button', { name: '新建文档', exact: true })
  const templates = page.getByRole('link', { name: '从模板开始' })
  for (const title of workbenchSampleTitles.slice(1)) {
    const created = await request.post(`${backend}/api/doc`, {
      headers: { Authorization: `Bearer ${token}`, 'Idempotency-Key': randomUUID() },
      data: { title },
    })
    expect((await created.json()).code).toBe(0)
  }
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const newestTitle = workbenchSampleTitles.at(-1)
  const newest = recent.getByRole('link', { name: newestTitle, exact: true })
  const owned = index.getByRole('link', { name: /我创建的文档\s*4/ })
  for (const width of [1280, 320]) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 850 })
    await page.goto('/home')
    await expect(page.getByText('你好，林舟')).toBeVisible()
    await expect(owned).toBeVisible()
    await expect(index.getByRole('link', { name: '查看我加入的小组，共0个' })).toBeVisible()
    await expect(newest.getByText('继续编辑')).toBeVisible()
    await expect(recent.getByText('继续编辑', { exact: true })).toHaveCount(1)
    for (const title of workbenchSampleTitles.slice(1)) {
      await expect(recent.getByRole('link', { name: title, exact: true })).toBeInViewport({ ratio: 1 })
    }
    await expect(create).toBeInViewport({ ratio: 1 })
    await expect(templates).toBeInViewport({ ratio: 1 })
    await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
    const bounds = {
      heading: await page.locator('.cp-workbench-heading').boundingBox(),
      firstDocument: await newest.boundingBox(),
      resourceIndex: await index.boundingBox(),
    }
    await testInfo.attach(`workbench-layout-${width}.json`, {
      body: JSON.stringify(bounds), contentType: 'application/json',
    })
    await page.screenshot({ path: testInfo.outputPath(`workbench-${width}.png`), fullPage: true, animations: 'disabled' })

    await newest.hover()
    await expect(newest.locator('.cp-recent-arrow')).toHaveCSS('transform', 'none')
    await create.focus()
    await page.keyboard.press('Tab')
    await expect(templates).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(recent.getByRole('link', { name: '全部文档' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(newest).toBeFocused()
    await page.screenshot({ path: testInfo.outputPath(`workbench-focus-${width}.png`), animations: 'disabled' })
    await page.keyboard.press('Enter')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(newestTitle)
    await page.getByRole('button', { name: '返回工作台' }).press('Enter')
    await expect(newest).toBeFocused()

    await templates.press('Enter')
    await expect(page).toHaveURL(/\/templates$/)
    await expect(page.getByRole('button', { name: '预览并使用会议纪要' })).toBeVisible()
    await page.goto('/home')
    await owned.press('Enter')
    await expect(page).toHaveURL(/\/docs\?scope=owned$/)
    await expect(page.getByRole('link', { name: newestTitle, exact: true })).toBeVisible()

    const overviewPath = '**/api/workspace/overview'
    const held = Promise.withResolvers()
    await page.route(overviewPath, async route => {
      await held.promise
      await route.fulfill({ status: 503, json: { code: 503 } })
    }, { times: 1 })
    try {
      await page.goto('/home')
      await expect(index.getByRole('status')).toHaveText('正在加载小组与项目…')
      await expect(newest).toBeInViewport({ ratio: 1 })
    } finally {
      held.resolve()
    }
    await expect(index.getByRole('alert')).toContainText('小组与项目概览暂时无法加载')
    await expect(newest).toBeInViewport({ ratio: 1 })
    await expect(page.locator('html')).toHaveJSProperty('scrollWidth', width)
    const overview = index.getByRole('region', { name: '小组与项目' })
    const action = overview.getByRole('button')
    await expect(action).toHaveCount(1)
    await expect(action).toHaveAccessibleName('重试概览')
    await expect(action).toHaveAccessibleDescription(/小组与项目概览暂时无法加载/)
    const retry = Promise.withResolvers()
    let reads = 0
    await page.route(overviewPath, async route => {
      if (++reads === 1) {
        await retry.promise
        await route.fulfill({ status: 503, json: { code: 503 } })
      } else await route.continue()
    })
    try {
      await action.press('Enter')
      await expect(action).toBeFocused()
      await expect(action).toHaveAttribute('aria-busy', 'true')
      await expect(overview.getByRole('link')).toHaveCount(0)
      await page.keyboard.press('Enter')
      await expect.poll(() => reads).toBe(1)
    } finally {
      retry.resolve()
    }
    await expect(action).toHaveAccessibleName('重试概览')
    await expect(action).toBeFocused()
    await page.keyboard.press('Enter')
    const groups = overview.getByRole('link', { name: '查看我加入的小组，共0个' })
    await expect(groups).toBeVisible()
    await expect(action).toHaveAccessibleName('刷新概览')
    await expect(action).toBeFocused()
    await expect(overview.getByRole('status')).toHaveText('小组与项目概览已加载')
    await page.keyboard.press('Tab')
    await expect(groups).toBeFocused()
    expect(reads).toBe(2)
    await page.unroute(overviewPath)

    const refresh = Promise.withResolvers()
    await page.route(overviewPath, async route => {
      await refresh.promise
      await route.continue()
    }, { times: 1 })
    try {
      await action.press('Enter')
      await expect(action).toHaveAttribute('aria-busy', 'true')
      await templates.focus()
    } finally {
      refresh.resolve()
    }
    await expect(groups).toBeVisible()
    await expect(templates).toBeFocused()
  }
  await create.press('Enter')
  await expect(page).toHaveURL(/\/docs\/\d+\?/)
  await expect(page.locator('.editor-save-status')).toHaveText('所有修改已保存')
}
