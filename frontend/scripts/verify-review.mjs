import { chromium } from '/home/node/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.mjs'
import { writeFile } from 'node:fs/promises'

const BASE = 'http://127.0.0.1:5173'
const OUT = '/tmp/verify'

const browser = await chromium.launch({
  executablePath: '/usr/bin/chromium',
  headless: true,
})
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  acceptDownloads: true,
  bypassCSP: true,
})

const page = await context.newPage()

await page.goto(`${BASE}/projection`, { waitUntil: 'networkidle' })
// 清掉本机已有数据后重开，保证验收从示例台账起步
await page.evaluate(() => localStorage.clear())
await page.reload({ waitUntil: 'networkidle' })
await page.waitForSelector('[data-testid="review-panel"]')

// CPU 降速 6 倍、关闭 HTTP 缓存（视口 1280×800 已在 context 里设定）
const cdp = await context.newCDPSession(page)
await cdp.send('Emulation.setCPUThrottlingRate', { rate: 6 })
await cdp.send('Network.setCacheDisabled', { cacheDisabled: true })
await page.screenshot({ path: `${OUT}/01-projection.png`, fullPage: true })

// 勾选本批三个版次，按各版本节填本批下发核对值
await page.getByTestId('review-select-new').click()
await page.waitForSelector('[data-testid="review-selection-PR-E26-V5"]')
await page.getByTestId('review-value-PR-W26-V3-W-03').fill('415.000')
await page.getByTestId('review-value-PR-W26-V3-E26').fill('500.020')
await page.getByTestId('review-value-PR-E26-V5-E-03').fill('500.600')
await page.getByTestId('review-value-PR-E26-V5-E26').fill('500.600')
await page.getByTestId('review-value-PR-N26-V1-N-02').fill('325.000')
await page.screenshot({ path: `${OUT}/02-selected.png`, fullPage: true })
await page.getByTestId('review-submit').click()
await page.waitForSelector('[data-testid="review-message"]')
console.log('submit1:', await page.getByTestId('review-message').innerText())

await page.screenshot({ path: `${OUT}/03-batch-partial.png`, fullPage: true })
// 原批应明确缺哪个版次的哪个点
const missingText = await page.getByTestId('review-missing-RB-1-PR-E26-V5-E26').innerText()
console.log('missing:', missingText)
const r01 = missingText.match(/缺[\s\S]*|PR-E26 V5 的 E26/)

// 补交正确报告
await page.getByTestId('review-supplement-value-PR-E26-V5-E26').fill('500.060')
await page.screenshot({ path: `${OUT}/04-supplement.png`, fullPage: true })
await page.getByTestId('review-supplement-submit').click()
await page.waitForTimeout(200)
console.log('supplement:', await page.getByTestId('review-message').innerText())
await page.screenshot({ path: `${OUT}/05-batch-complete.png`, fullPage: true })

const rowStatus = await page.getByTestId('row-102').getAttribute('data-status')
console.log('row 102 status:', rowStatus)

// 打开坐标转换页面，办理三笔独立原确认
await page.goto(`${BASE}/transform`, { waitUntil: 'networkidle' })
await page.waitForSelector('[data-testid="delivery-block"]')
await page.screenshot({ path: `${OUT}/06-transform.png`, fullPage: true })

const timings = []
for (const [index, transformId] of [201, 202, 203].entries()) {
  // 初次从行内“确认记录”进入；后续在原待办重新打开，继续同一笔交付
  const opener = index === 0
    ? page.getByTestId(`action-${transformId}-确认记录`)
    : page.getByTestId('delivery-target')
  if (index === 0) {
    await opener.click()
  } else {
    await page.getByTestId('delivery-target').selectOption(String(transformId))
    await page.getByTestId('delivery-open').click()
  }
  await page.waitForSelector('[data-testid="delivery-panel"]')
  const grid = index === 1 ? '东格网' : '西格网'
  await page.getByTestId(`delivery-choose-${grid}`).click()
  // 从点击起计时，到浏览器运行首个定时任务为止
  const firstTimer = await page.evaluate(async () => {
    const button = document.querySelector('[data-testid="delivery-confirm"]')
    const started = performance.now()
    if (!button) return -1
    button.click()
    await new Promise((resolve) => setTimeout(resolve, 0))
    return performance.now() - started
  })
  const elapsed = firstTimer
  timings.push({ transformId, grid, firstTimer: Math.round(firstTimer * 100) / 100, elapsed })
  await page.waitForSelector('[data-testid="delivery-done"]')
  console.log('delivered:', transformId, await page.getByTestId('delivery-done').innerText())
  await page.screenshot({ path: `${OUT}/07-delivered-${transformId}.png`, fullPage: true })
}

const sorted = [...timings].sort((a, b) => a.firstTimer - b.firstTimer)
console.log('timings:', JSON.stringify(timings, null, 2))
console.log('second (sorted):', JSON.stringify(sorted[1]))

// 重开页面后实际取得成果 CSV
await page.reload({ waitUntil: 'networkidle' })
const [download] = await Promise.all([
  page.waitForEvent('download'),
  page.getByTestId('export').click(),
])
const path = `${OUT}/transform.csv`
await download.saveAs(path)
const csv = await (await import('node:fs/promises')).readFile(path, 'utf8')
console.log('csv head:', csv.split('\n').slice(0, 2).join(' | '))
for (const id of [201, 202, 203]) {
  const line = csv.split('\n').find((item) => item.startsWith(`"${id}"`))
  console.log(`csv ${id}:`, line)
}
await page.screenshot({ path: `${OUT}/08-reloaded.png`, fullPage: true })

await writeFile(`${OUT}/timings.json`, JSON.stringify({ timings, sortedSecond: sorted[1] }, null, 2))
await browser.close()
