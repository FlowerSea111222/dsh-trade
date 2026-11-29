/**
 * 大盘云图（treemap heatmap）：面积 = 流通市值，颜色 = 当日涨跌幅（红涨绿跌）。
 *
 * 数据面走宿主半的 `/dshtrading-panel/api/heatmap`（腾讯行情榜单，宿主侧 60s
 * 缓存 + 代理感知 fetch），不直连第三方：浏览器里跨域会被拦、也会把第三方域名
 * 写进 CSP。布局自写 squarified treemap（~60 行），不引 d3——bundles 已经 3MB
 * 级别，为一个视图再加 300KB 不划算。
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ComponentType } from 'react'
import css from './heatmap.module.css'
import type { StageViewProps } from './stage-views.ts'
import type { Instrument } from './types.ts'

interface HeatRow {
  symbol: string
  name: string
  pct: number
  cap: number
  amount: number
}

interface HeatPayload {
  ok: boolean
  fetchedAt?: string
  rows?: HeatRow[]
  stats?: { up: number; down: number; flat: number; medianPct: number; totalCap: number }
  code?: string
  message?: string
}

interface Cell {
  row: HeatRow
  x: number
  y: number
  w: number
  h: number
}

const REFRESH_MS = 60_000
const MOUNT = '/dshtrading-panel/api/heatmap'

/** 模块级缓存：切走视图再切回来不闪空白（宿主侧也有 60s 缓存，这里只是省一次往返）。 */
let cached: { at: number; payload: HeatPayload } | null = null

function bucketColor(pct: number): string {
  if (!Number.isFinite(pct)) return '#555b66'
  if (pct >= 9) return '#9e0b12'
  if (pct >= 5) return '#bd1418'
  if (pct >= 3) return '#d3262a'
  if (pct >= 1) return '#e04b46'
  if (pct > 0) return '#e97a70'
  if (pct === 0) return '#5a6069'
  if (pct > -1) return '#6fa98a'
  if (pct > -3) return '#4d9068'
  if (pct > -5) return '#377a52'
  if (pct > -9) return '#23653f'
  return '#155031'
}

/**
 * squarified treemap（Bruls/Huizing/van Wijk）：每次把面积最接近一条边的行整行
 * 摆下去，逼近 1:1 的块。输入必须按权重降序，否则长条化。
 */
function layoutTreemap(rows: HeatRow[], width: number, height: number): Cell[] {
  const cells: Cell[] = []
  if (rows.length === 0 || width <= 0 || height <= 0) return cells
  const total = rows.reduce((sum, row) => sum + row.cap, 0)
  if (!(total > 0)) return cells
  const scale = (width * height) / total
  let pending = rows.map(row => ({ row, area: row.cap * scale }))
  let x = 0
  let y = 0
  let w = width
  let h = height

  const worst = (rowAreas: number[], side: number): number => {
    const sum = rowAreas.reduce((a, b) => a + b, 0)
    if (sum <= 0) return Number.POSITIVE_INFINITY
    const max = Math.max(...rowAreas)
    const min = Math.min(...rowAreas)
    return Math.max((side * side * max) / (sum * sum), (sum * sum) / (side * side * min))
  }

  while (pending.length > 0) {
    const side = Math.min(w, h)
    let take = 1
    let best = worst([pending[0].area], side)
    while (take < pending.length) {
      const candidate = pending.slice(0, take + 1).map(item => item.area)
      const score = worst(candidate, side)
      if (score > best) break
      best = score
      take += 1
    }
    const rowItems = pending.slice(0, take)
    pending = pending.slice(take)
    const rowArea = rowItems.reduce((sum, item) => sum + item.area, 0)
    if (w >= h) {
      const rowWidth = rowArea / h
      let cursor = y
      for (const item of rowItems) {
        const itemHeight = rowArea > 0 ? (item.area / rowArea) * h : 0
        cells.push({ row: item.row, x, y: cursor, w: rowWidth, h: itemHeight })
        cursor += itemHeight
      }
      x += rowWidth
      w -= rowWidth
    } else {
      const rowHeight = rowArea / w
      let cursor = x
      for (const item of rowItems) {
        const itemWidth = rowArea > 0 ? (item.area / rowArea) * w : 0
        cells.push({ row: item.row, x: cursor, y, w: itemWidth, h: rowHeight })
        cursor += itemWidth
      }
      y += rowHeight
      h -= rowHeight
    }
  }
  return cells
}

function pctLabel(pct: number): string {
  const sign = pct > 0 ? '+' : ''
  return `${sign}${pct.toFixed(2)}%`
}

function capLabel(cap: number): string {
  if (cap >= 10000) return `${(cap / 10000).toFixed(2)} 万亿`
  return `${cap.toFixed(0)} 亿`
}

function amountLabel(amount: number): string {
  if (amount >= 10000) return `${(amount / 10000).toFixed(2)} 万亿`
  return `${amount.toFixed(0)} 亿`
}

export interface HeatMapStageProps extends StageViewProps {
  onPick?: (instrument: Instrument) => void
}

export function HeatMapStage({ t, onPick }: HeatMapStageProps) {
  const [payload, setPayload] = useState<HeatPayload | null>(cached?.payload ?? null)
  const [failed, setFailed] = useState<string>('')
  const [size, setSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 })
  const [hover, setHover] = useState<{ cell: Cell; x: number; y: number } | null>(null)
  const boxRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    let alive = true
    const load = async (): Promise<void> => {
      try {
        const response = await fetch(`${MOUNT}?pages=16&limit=600`, { headers: { accept: 'application/json' } })
        const wire = await response.json() as HeatPayload
        if (!alive) return
        if (wire.ok !== true || !Array.isArray(wire.rows)) {
          setFailed(wire.message ?? wire.code ?? `HTTP ${response.status}`)
          return
        }
        cached = { at: Date.now(), payload: wire }
        setPayload(wire)
        setFailed('')
      } catch (error) {
        if (alive) setFailed(error instanceof Error ? error.message : String(error))
      }
    }
    void load()
    const timer = setInterval(() => { void load() }, REFRESH_MS)
    return () => { alive = false; clearInterval(timer) }
  }, [])

  useEffect(() => {
    const element = boxRef.current
    if (element === null) return undefined
    const measure = (): void => {
      const rect = element.getBoundingClientRect()
      setSize(prev => {
        const w = Math.round(rect.width)
        const h = Math.round(rect.height)
        return prev.w === w && prev.h === h ? prev : { w, h }
      })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => { observer.disconnect() }
  }, [])

  const rows = payload?.rows ?? []
  const cells = useMemo(() => {
    if (rows.length === 0 || size.w === 0 || size.h === 0) return []
    return layoutTreemap(rows, size.w, size.h)
  }, [rows, size.w, size.h])

  const stats = payload?.stats
  const updated = payload?.fetchedAt !== undefined
    ? new Date(payload.fetchedAt).toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit' })
    : ''

  return (
    <div className={css.root} data-dshtrading-heatmap="">
      <div className={css.legend}>
        <span className={css.legendTitle}>{t('heatmap.hint')}</span>
        {stats !== undefined && (
          <span className={css.counts}>
            <span className={css.up}>{t('heatmap.up')} {stats.up}</span>
            <span className={css.down}>{t('heatmap.down')} {stats.down}</span>
            <span className={css.flat}>{t('heatmap.flat')} {stats.flat}</span>
            <span className={css.median}>{t('heatmap.median')} {pctLabel(stats.medianPct)}</span>
          </span>
        )}
        <span className={css.scale}>
          <i style={{ background: '#155031' }} />
          <i style={{ background: '#377a52' }} />
          <i style={{ background: '#6fa98a' }} />
          <i style={{ background: '#5a6069' }} />
          <i style={{ background: '#e97a70' }} />
          <i style={{ background: '#d3262a' }} />
          <i style={{ background: '#9e0b12' }} />
        </span>
        {updated !== '' && <span className={css.stamp}>{t('heatmap.updated')} {updated}</span>}
      </div>
      <div className={css.canvas} ref={boxRef}>
        {failed !== '' && <div className={css.state}>{t('heatmap.unavailable')} · {failed}</div>}
        {failed === '' && payload === null && <div className={css.state}>{t('heatmap.loading')}</div>}
        {failed === '' && payload !== null && cells.length === 0 && <div className={css.state}>{t('heatmap.loading')}</div>}
        {cells.map((cell) => {
          const big = cell.w >= 64 && cell.h >= 34
          const medium = cell.w >= 40 && cell.h >= 22
          const font = Math.max(9, Math.min(18, Math.min(cell.w, cell.h) / 5.2))
          return (
            <button
              key={cell.row.symbol}
              type="button"
              className={css.tile}
              style={{
                left: cell.x,
                top: cell.y,
                width: Math.max(0, cell.w - 1),
                height: Math.max(0, cell.h - 1),
                background: bucketColor(cell.row.pct),
              }}
              data-big={big ? 'true' : undefined}
              onMouseMove={(event) => {
                const host = boxRef.current?.getBoundingClientRect()
                setHover({
                  cell,
                  x: event.clientX - (host?.left ?? 0),
                  y: event.clientY - (host?.top ?? 0),
                })
              }}
              onMouseLeave={() => { setHover(null) }}
              onClick={() => { onPick?.({ market: 'cn', symbol: cell.row.symbol, name: cell.row.name }) }}
              title={`${cell.row.name} ${cell.row.symbol} ${pctLabel(cell.row.pct)}`}
            >
              {medium && <span className={css.name} style={{ fontSize: font }}>{cell.row.name}</span>}
              {medium && <span className={css.pct} style={{ fontSize: font }}>{pctLabel(cell.row.pct)}</span>}
              {big && <span className={css.cap} style={{ fontSize: Math.max(8, font * 0.7) }}>{capLabel(cell.row.cap)}</span>}
            </button>
          )
        })}
        {hover !== null && (
          <div
            className={css.tip}
            style={{
              left: Math.min(hover.x + 14, Math.max(0, size.w - 200)),
              top: Math.min(hover.y + 14, Math.max(0, size.h - 92)),
            }}
          >
            <div className={css.tipName}>{hover.cell.row.name} <span>{hover.cell.row.symbol}</span></div>
            <div className={css.tipRow}><span>{t('heatmap.pct')}</span><b style={{ color: bucketColor(hover.cell.row.pct) === '#5a6069' ? '#c9ced6' : bucketColor(hover.cell.row.pct) }}>{pctLabel(hover.cell.row.pct)}</b></div>
            <div className={css.tipRow}><span>{t('heatmap.cap')}</span><b>{capLabel(hover.cell.row.cap)}</b></div>
            <div className={css.tipRow}><span>{t('heatmap.amount')}</span><b>{amountLabel(hover.cell.row.amount)}</b></div>
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * 注册面：注册表只接受 ComponentType<StageViewProps>，而云图点选要回写 selection
 * 并跳回行情视图（两者都在 index.ts 的 apply 闭包里）。用工厂把回调缝进去，
 * 避免 HeatMapStage 反向 import index.ts 形成环。
 */
export function createHeatMapView(onPick: (instrument: Instrument) => void): ComponentType<StageViewProps> {
  return function HeatMapView(props: StageViewProps) {
    return <HeatMapStage {...props} onPick={onPick} />
  }
}
