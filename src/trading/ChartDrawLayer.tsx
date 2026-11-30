/**
 * K 线画图覆盖层（直线 / 自由笔画）。
 *
 * 坐标锚定：不存像素，存「逻辑下标 + 价格」——`timeScale().coordinateToLogical(x)` 与
 * `series.coordinateToPrice(y)` 换算而来，重绘走 `logicalToCoordinate` / `priceToCoordinate`，
 * 因此平移、缩放、换周期时画的东西仍贴着对应的 K 线走。
 *
 * 图表实例由 TvChart / IntradayChart 挂在容器上（`__dshtradingChart = { chart, series }`），
 * 本组件只读它，不参与图表生命周期。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { IChartApi, ISeriesApi, Logical } from 'lightweight-charts'
import type { MarketLocaleKey } from '../trading/contract.ts'
import css from './chart-draw.module.css'

export type DrawTool = 'line' | 'free'

interface Point {
  l: number
  p: number
}

interface Shape {
  id: string
  type: DrawTool
  color: string
  pts: Point[]
}

interface ChartHandle {
  chart: IChartApi
  series: ISeriesApi<'Candlestick'> | ISeriesApi<'Area'> | ISeriesApi<'Line'>
}

const PALETTE = ['#e5484d', '#f5a524', '#3b82f6', '#22c55e', '#a855f7', '#e5e7eb']
const DEFAULT_COLOR = '#e5484d'
const STORE_PREFIX = 'dshtrading.panel.draw.v1.'
const HIT_MIN_DISTANCE = 2

function storeKey(dataKey: string): string {
  return STORE_PREFIX + dataKey
}

function readShapes(dataKey: string): Shape[] {
  try {
    const raw = window.localStorage.getItem(storeKey(dataKey))
    if (!raw) return []
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is Shape => {
      if (typeof item !== 'object' || item === null) return false
      const shape = item as Partial<Shape>
      return (
        typeof shape.id === 'string' &&
        (shape.type === 'line' || shape.type === 'free') &&
        typeof shape.color === 'string' &&
        Array.isArray(shape.pts) &&
        shape.pts.every((pt) => typeof pt?.l === 'number' && typeof pt?.p === 'number')
      )
    })
  } catch {
    return []
  }
}

function writeShapes(dataKey: string, shapes: Shape[]): void {
  try {
    if (shapes.length === 0) window.localStorage.removeItem(storeKey(dataKey))
    else window.localStorage.setItem(storeKey(dataKey), JSON.stringify(shapes))
  } catch {
    /* 隐私模式忽略 */
  }
}

/** 在图表宿主里找到 TvChart/IntradayChart 挂出来的图表句柄。 */
function findChart(host: HTMLElement): ChartHandle | null {
  const candidates = host.querySelectorAll<HTMLElement>('*')
  for (const el of Array.from(candidates)) {
    const handle = (el as unknown as { __dshtradingChart?: ChartHandle }).__dshtradingChart
    if (handle && handle.chart) return handle
  }
  return null
}

export interface ChartDrawLayerProps {
  hostRef: React.RefObject<HTMLDivElement | null>
  /** `${market}:${symbol}:${interval}`，画的东西按标的与周期隔离。 */
  dataKey: string
  active: boolean
  tool: DrawTool
  onToolChange?: (tool: DrawTool) => void
  t: (key: MarketLocaleKey) => string
}

export function ChartDrawLayer({ hostRef, dataKey, active, tool, onToolChange, t }: ChartDrawLayerProps): React.ReactElement | null {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const [shapes, setShapes] = useState<Shape[]>(() => readShapes(dataKey))
  const [color, setColor] = useState<string>(DEFAULT_COLOR)
  const [draft, setDraft] = useState<Shape | null>(null)
  const draftRef = useRef<Shape | null>(null)
  const shapesRef = useRef<Shape[]>(shapes)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    shapesRef.current = shapes
  }, [shapes])

  // 换标的/周期：读回这一组自己的画。
  useEffect(() => {
    setShapes(readShapes(dataKey))
    setDraft(null)
    draftRef.current = null
  }, [dataKey])

  useEffect(() => {
    draftRef.current = draft
  }, [draft])

  const toXY = useCallback(
    (handle: ChartHandle, pt: Point): { x: number; y: number } | null => {
      const x = handle.chart.timeScale().logicalToCoordinate(pt.l as Logical)
      const y = handle.series.priceToCoordinate(pt.p)
      if (x === null || y === null) return null
      return { x, y }
    },
    [],
  )

  const paint = useCallback((): void => {
    const host = hostRef.current
    const canvas = canvasRef.current
    if (!host || !canvas) return
    const ratio = window.devicePixelRatio || 1
    const width = host.clientWidth
    const height = host.clientHeight
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(height * ratio)
    }
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, width, height)

    const handle = findChart(host)
    if (!handle) {
      setReady(false)
      return
    }
    setReady(true)

    const all = draftRef.current ? [...shapesRef.current, draftRef.current] : shapesRef.current
    for (const shape of all) {
      if (shape.pts.length < 1) continue
      ctx.strokeStyle = shape.color
      ctx.lineWidth = 1.6
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      ctx.beginPath()
      const first = toXY(handle, shape.pts[0])
      if (!first) continue
      ctx.moveTo(first.x, first.y)
      const rest = shape.type === 'line' && shape.pts.length > 2 ? [shape.pts[shape.pts.length - 1]] : shape.pts.slice(1)
      for (const pt of rest) {
        const xy = toXY(handle, pt)
        if (xy) ctx.lineTo(xy.x, xy.y)
      }
      ctx.stroke()
    }
  }, [hostRef, toXY])

  // 重绘：形状变化、尺寸变化、时轴平移/缩放。
  useEffect(() => {
    paint()
    const host = hostRef.current
    if (!host) return
    const observer = new ResizeObserver(() => { paint() })
    observer.observe(host)
    const handle = findChart(host)
    const unsubscribe = handle?.chart.timeScale().subscribeVisibleLogicalRangeChange(() => { paint() })
    const timer = window.setTimeout(() => { paint() }, 120)
    return () => {
      observer.disconnect()
      unsubscribe?.()
      window.clearTimeout(timer)
    }
  }, [paint, shapes, draft, dataKey, active])

  const pointerToPoint = useCallback((event: React.PointerEvent<HTMLCanvasElement>): Point | null => {
    const host = hostRef.current
    const canvas = canvasRef.current
    if (!host || !canvas) return null
    const handle = findChart(host)
    if (!handle) return null
    const rect = canvas.getBoundingClientRect()
    const x = event.clientX - rect.left
    const y = event.clientY - rect.top
    const logical = handle.chart.timeScale().coordinateToLogical(x)
    const price = handle.series.coordinateToPrice(y)
    if (logical === null || price === null) return null
    return { l: logical, p: price }
  }, [hostRef])

  const commit = useCallback((): void => {
    const shape = draftRef.current
    if (!shape) return
    const host = hostRef.current
    const canvas = canvasRef.current
    let keep = shape.pts.length > 1
    if (keep && shape.type === 'line' && host && canvas) {
      // 拖得太短（误触）不留。
      const rect = canvas.getBoundingClientRect()
      void rect
      keep = Math.abs(shape.pts[shape.pts.length - 1].l - shape.pts[0].l) >= 0.2 || shape.pts.length > 2
    }
    if (keep) {
      const next = [...shapesRef.current, shape]
      shapesRef.current = next
      setShapes(next)
      writeShapes(dataKey, next)
    }
    draftRef.current = null
    setDraft(null)
    paint()
  }, [dataKey, hostRef, paint])

  const undo = useCallback((): void => {
    const next = shapesRef.current.slice(0, -1)
    shapesRef.current = next
    setShapes(next)
    writeShapes(dataKey, next)
  }, [dataKey])

  const clear = useCallback((): void => {
    shapesRef.current = []
    setShapes([])
    writeShapes(dataKey, [])
  }, [dataKey])

  const onPointerDown = useCallback((event: React.PointerEvent<HTMLCanvasElement>): void => {
    if (!active) return
    const point = pointerToPoint(event)
    if (!point) return
    event.currentTarget.setPointerCapture(event.pointerId)
    const shape: Shape = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, type: tool, color, pts: [point] }
    draftRef.current = shape
    setDraft(shape)
  }, [active, color, pointerToPoint, tool])

  const onPointerMove = useCallback((event: React.PointerEvent<HTMLCanvasElement>): void => {
    if (!active) return
    const shape = draftRef.current
    if (!shape) return
    const point = pointerToPoint(event)
    if (!point) return
    if (shape.type === 'line') {
      const next = { ...shape, pts: [shape.pts[0], point] }
      draftRef.current = next
      setDraft(next)
      return
    }
    const last = shape.pts[shape.pts.length - 1]
    if (last && Math.abs(last.l - point.l) < 0.02 && Math.abs(last.p - point.p) < 0.01) return
    const next = { ...shape, pts: [...shape.pts, point] }
    draftRef.current = next
    setDraft(next)
  }, [active, pointerToPoint])

  const onPointerUp = useCallback((): void => {
    if (!active) return
    commit()
  }, [active, commit])

  const toolbar = useMemo(() => {
    if (!active) return null
    return (
      <div className={css.toolbar} role="toolbar" aria-label={t('draw.toggle') || '画图'}>
        <span className={css.tools}>
          <button
            type="button"
            className={css.tool}
            data-active={tool === 'line' ? 'true' : undefined}
            title={t('draw.line') || '直线'}
            onClick={() => { onToolChange?.('line') }}
          >
            {t('draw.line') || '直线'}
          </button>
          <button
            type="button"
            className={css.tool}
            data-active={tool === 'free' ? 'true' : undefined}
            title={t('draw.free') || '自由笔画'}
            onClick={() => { onToolChange?.('free') }}
          >
            {t('draw.free') || '自由'}
          </button>
        </span>
        <span className={css.colors} role="group" aria-label={t('draw.color') || '颜色'}>
          {PALETTE.map((item) => (
            <button
              key={item}
              type="button"
              className={css.swatch}
              style={{ background: item }}
              data-active={color === item ? 'true' : undefined}
              aria-label={item}
              title={item}
              onClick={() => { setColor(item) }}
            />
          ))}
        </span>
        <button type="button" className={css.tool} onClick={undo} title={t('draw.undo') || '撤销'}>
          {t('draw.undo') || '撤销'}
        </button>
        <button type="button" className={css.tool} onClick={clear} title={t('draw.clear') || '清除'}>
          {t('draw.clear') || '清除'}
        </button>
        <span className={css.hint}>{ready ? (t('draw.hint') || '在图上拖动绘制') : (t('draw.loading') || '图表未就绪')}</span>
      </div>
    )
  }, [active, clear, color, onToolChange, ready, t, tool, undo])

  return (
    <>
      {toolbar}
      <canvas
        ref={canvasRef}
        className={css.canvas}
        data-dshtrading-draw=""
        data-active={active ? 'true' : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onPointerLeave={() => { if (draftRef.current) commit() }}
      />
    </>
  )
}
