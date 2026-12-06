const { test, expect } = require('./fixtures')
const { soloReady } = require('./helpers')

// ─── Jake, 2026-12-06: "i like the UI of your chart though, please implement this style across all charts on the app" ─────────────────────────────
// docs/bugs/2026-12-06-one-chart-style-across-the-app.md. Every chart goes through _renderMetricChart, so the look is checked there: the main line has a
// gradient beneath it and the others none, no grid or axis border, only the latest point carries a dot (by date, whatever order the rows came in), and
// a one-line caption sits under the chart, replaced (never stacked) on a redraw and gone when a redraw has none.
//
// Nothing is read or written: the chart is drawn into a scratch host.

async function draw(page, opts) {
  return page.evaluate((opts) => {
    let host = document.getElementById('cl-host')
    if (!host) { host = document.createElement('div'); host.id = 'cl-host'; host.innerHTML = '<div id="cl-wrap" style="position:relative;height:160px;width:340px"><canvas id="cl-chart"></canvas></div>'; document.body.appendChild(host) }
    const ch = _renderMetricChart('cl-chart', { height: true, legend: false, ...opts })
    const ctx = (ds, i) => ({ dataIndex: i, chart: ch, dataset: ch.data.datasets[ds] })
    return {
      fill: ch.data.datasets.map(d => d.fill),
      gradient: ch.data.datasets.map(d => typeof d.backgroundColor === 'function'),
      radii: ch.data.datasets.map((d, ds) => d.data.map((_, i) => (typeof d.pointRadius === 'function' ? d.pointRadius(ctx(ds, i)) : d.pointRadius))),
      yGrid: ch.options.scales.y.grid.display, xGrid: ch.options.scales.x.grid.display, yBorder: ch.options.scales.y.border.display,
      captions: [...host.querySelectorAll('[data-chart-caption]')].map(e => e.textContent),
      captionAfterWrap: document.getElementById('cl-wrap').nextElementSibling?.hasAttribute('data-chart-caption') || false,
    }
  }, opts)
}

test.describe('One chart look across the app (2026-12-06)', () => {
  test.beforeEach(async ({ page }) => { await soloReady(page) })

  test('the main line has the gradient and a dot on its latest point only; a dashed average gets neither; no grid', async ({ page }) => {
    const r = await draw(page, {
      labels: ['a', 'b', 'c', 'd'],
      series: [{ data: [100, 101, null, 99], colour: '#6366f1', fill: true }, { data: [100, 100.5, 100.3, 100], colour: '#6366f1', dashed: true, pointRadius: 0 }],
      caption: 'Each weigh-in; dashed is the 7-day average.',
    })
    expect(r.fill).toEqual(['start', false])
    expect(r.gradient).toEqual([true, false])
    expect(r.radii[0], 'the latest point with a value carries the one dot').toEqual([0, 0, 0, 4.5])
    expect(r.radii[1], 'a series that sets its own radius keeps it').toEqual([0, 0, 0, 0])
    expect([r.yGrid, r.xGrid, r.yBorder]).toEqual([false, false, false])
    expect(r.captions).toEqual(['Each weigh-in; dashed is the 7-day average.'])
    expect(r.captionAfterWrap, 'under the chart box, not inside it').toBe(true)
  })

  test('with no series marked, the first solid line is the main one, unless it opts out', async ({ page }) => {
    const r = await draw(page, { labels: ['wk 1', 'wk 2'], series: [{ data: [1, 2], colour: '#6366f1' }, { data: [1, 1.5], colour: '#94a3b8', dashed: true }] })
    expect(r.gradient).toEqual([true, false])
    const r2 = await draw(page, { labels: ['a', 'b'], series: [{ data: [1, 2], colour: '#6366f1', fill: false }, { data: [1, 1.5], colour: '#22c55e', dashed: true }] })
    expect(r2.gradient, 'Left/Right: two lines, neither filled').toEqual([false, false])
  })

  test('spaced by date, the dot goes on the latest DATE even when the rows came newest first', async ({ page }) => {
    const r = await draw(page, { labels: ['x', 'y', 'z'], dates: ['2026-09-08', '2026-07-20', '2026-06-01'], series: [{ data: [160, 150, 140], colour: '#6366f1', fill: true }] })
    expect(r.radii[0]).toEqual([4.5, 0, 0])
  })

  test('a redraw replaces the caption rather than adding a second, and a redraw without one removes it', async ({ page }) => {
    const opts = { labels: ['a', 'b'], series: [{ data: [1, 2], fill: true }] }
    await draw(page, { ...opts, caption: 'First.' })
    expect((await draw(page, { ...opts, caption: 'Second.' })).captions).toEqual(['Second.'])
    expect((await draw(page, opts)).captions).toEqual([])
  })

  test('a hidden chart box takes its caption with it (too few weigh-ins, a folded panel)', async ({ page }) => {
    await draw(page, { labels: ['a', 'b'], series: [{ data: [1, 2], fill: true }], caption: 'Shown with the chart.' })
    const cap = page.locator('#cl-host [data-chart-caption]')
    await expect(cap).toBeVisible()
    await page.evaluate(() => { document.getElementById('cl-wrap').hidden = true })
    await expect(cap).toBeHidden()
    await page.evaluate(() => { const w = document.getElementById('cl-wrap'); w.hidden = false; w.style.display = 'none' })
    await expect(cap).toBeHidden()
  })

  test('a chart that fails to draw leaves no caption', async ({ page }) => {
    const r = await page.evaluate(() => {
      const host = document.createElement('div'); host.id = 'cl-fail'; host.innerHTML = '<div><canvas id="cl-fail-chart"></canvas></div>'; document.body.appendChild(host)
      const real = window.Chart; window.Chart = function () { throw new Error('E2E draw refused') }
      try { _renderMetricChart('cl-fail-chart', { labels: ['a'], series: [{ data: [1] }], caption: 'Should not appear.' }) } catch {} finally { window.Chart = real }
      return host.querySelectorAll('[data-chart-caption]').length
    })
    expect(r).toBe(0)
  })

  test('a time value box asks for minutes:seconds; any other unit a number', async ({ page }) => {
    const r = await page.evaluate(() => {
      const i = document.createElement('input')
      _perfValueInputSync(i, 'min'); const min = [i.getAttribute('inputmode'), i.placeholder]
      _perfValueInputSync(i, 'kg'); const kg = [i.getAttribute('inputmode'), i.placeholder]
      return { min, kg }
    })
    expect(r.min).toEqual(['text', 'e.g. 22:50'])
    expect(r.kg[0]).toBe('decimal')
  })
})
