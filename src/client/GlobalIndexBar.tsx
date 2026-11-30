/**
 * 全球指数条（左栏顶部）。
 *
 * 数据：宿主半 `/dshtrading-panel/api/indices`（腾讯为主 + 新浪补日经/DAX，20s 缓存）。
 * 展示：名称 / 点位 / 涨跌幅 / 状态（交易中·盘前·午间休市·已收盘）。
 * 自定义：齿轮里勾选要显示的指数，存 localStorage，默认 6 条。
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { MarketLocaleKey } from '../trading/contract.ts'
import { IconSettings, IconClose } from '../trading/icons.tsx'
import css from './global-index-bar.module.css'

const MOUNT = '/dshtrading-panel/api/indices'
const REFRESH_MS = 20_000
const STORE_KEY = 'dshtrading.panel.indices.v1'

type IndexStatus = 'trading' | 'pre' | 'lunch' | 'closed'

interface IndexRow {
  id: string
  name: string
  market: 'cn' | 'hk' | 'us' | 'jp' | 'de' | 'uk'
  price: number
  change: number
  pct: number
  status: IndexStatus
}

interface CatalogRow {
  id: string
  name: string
  market: IndexRow['market']
}

const DEFAULT_IDS = ['sh000001', 'hkHSI', 'usIXIC', 'usINX', 'usDJI', 'int_nikkei']

/** 与宿主半 INDEX_CATALOG 同源：勾选面板要能列出「当前没数据」的指数。 */
const CATALOG: CatalogRow[] = [
  { id: 'sh000001', name: '上证指数', market: 'cn' },
  { id: 'sz399001', name: '深证成指', market: 'cn' },
  { id: 'sz399006', name: '创业板指', market: 'cn' },
  { id: 'sh000300', name: '沪深300', market: 'cn' },
  { id: 'sh000688', name: '科创50', market: 'cn' },
  { id: 'hkHSI', name: '恒生指数', market: 'hk' },
  { id: 'hkHSTECH', name: '恒生科技', market: 'hk' },
  { id: 'usDJI', name: '道琼斯', market: 'us' },
  { id: 'usIXIC', name: '纳斯达克', market: 'us' },
  { id: 'usINX', name: '标普500', market: 'us' },
  { id: 'usNDX', name: '纳斯达克100', market: 'us' },
  { id: 'int_nikkei', name: '日经225', market: 'jp' },
  { id: 'int_dax30', name: '德国DAX', market: 'de' },
  { id: 'ukUKX', name: '富时100', market: 'uk' },
]

const STATUS_KEY: Record<IndexStatus, MarketLocaleKey> = {
  trading: 'indices.status.trading',
  pre: 'indices.status.pre',
  lunch: 'indices.status.lunch',
  closed: 'indices.status.closed',
}

function readIds(): string[] {
  try {
    const raw = window.localStorage.getItem(STORE_KEY)
    if (!raw) return DEFAULT_IDS
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return DEFAULT_IDS
    const ids = parsed.filter((v): v is string => typeof v === 'string')
    return ids.length > 0 ? ids : DEFAULT_IDS
  } catch {
    return DEFAULT_IDS
  }
}

function formatPrice(value: number): string {
  return value.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

/** 指数条 id → 连接器可识别的标的：点一下切到该指数的 K 线。 */
const SELECTABLE: Record<string, { market: string; symbol: string }> = {
  sh000001: { market: 'cn', symbol: 'sh000001' },
  sz399001: { market: 'cn', symbol: 'sz399001' },
  sz399006: { market: 'cn', symbol: 'sz399006' },
  sh000300: { market: 'cn', symbol: 'sh000300' },
  sh000688: { market: 'cn', symbol: 'sh000688' },
  hkHSI: { market: 'hk', symbol: 'hkHSI' },
  hkHSTECH: { market: 'hk', symbol: 'hkHSTECH' },
  usDJI: { market: 'us', symbol: '^DJI' },
  usIXIC: { market: 'us', symbol: '^IXIC' },
  usINX: { market: 'us', symbol: '^GSPC' },
  usNDX: { market: 'us', symbol: '^NDX' },
}

export interface GlobalIndexBarProps {
  t: (key: MarketLocaleKey) => string
  /** 点某一行：切到该指数在行情页的 K 线。 */
  onSelect?: (target: { market: string; symbol: string; name: string }) => void
}

export function GlobalIndexBar({ t, onSelect }: GlobalIndexBarProps): React.ReactElement {
  const [rows, setRows] = useState<IndexRow[]>([])
  const [ids, setIds] = useState<string[]>(() => (typeof window === 'undefined' ? DEFAULT_IDS : readIds()))
  const [failed, setFailed] = useState(false)
  const [menuOpen, setMenuOpen] = useState(false)
  const aliveRef = useRef(true)

  const load = useCallback(async (): Promise<void> => {
    try {
      const response = await fetch(MOUNT, { credentials: 'include' })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const payload = (await response.json()) as { ok?: boolean; rows?: IndexRow[] }
      if (!aliveRef.current) return
      if (!payload.ok || !Array.isArray(payload.rows)) throw new Error('bad payload')
      setRows(payload.rows)
      setFailed(false)
    } catch {
      if (aliveRef.current) setFailed(true)
    }
  }, [])

  useEffect(() => {
    aliveRef.current = true
    void load()
    const timer = window.setInterval(() => { void load() }, REFRESH_MS)
    return () => {
      aliveRef.current = false
      window.clearInterval(timer)
    }
  }, [load])

  const visible = useMemo(() => {
    const want = new Set(ids)
    return rows.filter((row) => want.has(row.id))
  }, [ids, rows])

  const toggleId = useCallback((id: string): void => {
    setIds((prev) => {
      const has = prev.includes(id)
      const next = has ? prev.filter((v) => v !== id) : [...prev, id]
      const settled = next.length > 0 ? next : prev
      try {
        window.localStorage.setItem(STORE_KEY, JSON.stringify(settled))
      } catch {
        /* 隐私模式忽略 */
      }
      return settled
    })
  }, [])

  const resetIds = useCallback((): void => {
    setIds(DEFAULT_IDS)
    try {
      window.localStorage.setItem(STORE_KEY, JSON.stringify(DEFAULT_IDS))
    } catch {
      /* ignore */
    }
  }, [])

  const statusText = useCallback(
    (status: IndexStatus): string => t(STATUS_KEY[status]) || status,
    [t],
  )

  return (
    <div className={css.wrap} data-dshtrading-panel-indices="">
      <div className={css.head}>
        <span className={css.title}>{t('panel.indices') || '全球指数'}</span>
        <button
          type="button"
          className={css.gear}
          title={t('panel.indicesConfig') || '选择显示的指数'}
          aria-label={t('panel.indicesConfig') || '选择显示的指数'}
          aria-expanded={menuOpen}
          onClick={() => { setMenuOpen((v) => !v) }}
        >
          <IconSettings size={13} />
        </button>
      </div>

      {menuOpen ? (
        <>
          <div className={css.scrim} onClick={() => { setMenuOpen(false) }} aria-hidden="true" />
          <div className={css.menu} role="dialog" aria-label={t('panel.indicesConfig') || '选择显示的指数'}>
            <div className={css.menuHead}>
              <span>{t('panel.indicesConfig') || '选择显示的指数'}</span>
              <button type="button" className={css.menuClose} onClick={() => { setMenuOpen(false) }} aria-label={t('panel.exit') || '关闭'}>
                <IconClose size={12} />
              </button>
            </div>
            <div className={css.menuList}>
              {CATALOG.map((row) => (
                <label key={row.id} className={css.menuRow}>
                  <input
                    type="checkbox"
                    checked={ids.includes(row.id)}
                    onChange={() => { toggleId(row.id) }}
                  />
                  <span className={css.menuName}>{row.name}</span>
                  <span className={css.menuMarket}>{row.market.toUpperCase()}</span>
                </label>
              ))}
              {rows.length === 0 ? <div className={css.menuEmpty}>{t('panel.indicesEmpty') || '暂无指数数据'}</div> : null}
            </div>
            <button type="button" className={css.menuReset} onClick={resetIds}>
              {t('panel.indicesReset') || '恢复默认'}
            </button>
          </div>
        </>
      ) : null}

      <div className={css.list}>
        {visible.map((row) => {
          const target = SELECTABLE[row.id] ?? null
          const clickable = Boolean(target && onSelect)
          return (
          <div
            key={row.id}
            className={css.row}
            data-status={row.status}
            data-clickable={clickable ? 'true' : undefined}
            role={clickable ? 'button' : undefined}
            tabIndex={clickable ? 0 : undefined}
            title={clickable ? `${row.name} · 点击查看 K 线` : `${row.name} · ${row.id}`}
            onClick={() => { if (target && onSelect) onSelect({ ...target, name: row.name }) }}
            onKeyDown={(event) => {
              if (!clickable || !target || !onSelect) return
              if (event.key !== 'Enter' && event.key !== ' ') return
              event.preventDefault()
              onSelect({ ...target, name: row.name })
            }}
          >
            <span className={css.name} title={row.name}>{row.name}</span>
            <span className={css.price}>{formatPrice(row.price)}</span>
            <span
              className={css.pct}
              data-dir={row.pct > 0 ? 'up' : row.pct < 0 ? 'down' : 'flat'}
              title={row.status === 'pre' && row.pct === 0 ? (t('indices.preNoChange') || '盘前暂无涨跌') : undefined}
            >
              {row.status === 'pre' && row.pct === 0
                ? '—'
                : `${row.pct > 0 ? '+' : ''}${row.pct.toFixed(2)}%`}
            </span>
            <span className={css.status} data-status={row.status}>{statusText(row.status)}</span>
          </div>
          )
        })}
        {visible.length === 0 ? (
          <div className={css.empty}>
            {failed ? (t('panel.indicesError') || '指数数据不可用') : (t('panel.indicesEmpty') || '暂无指数数据')}
          </div>
        ) : null}
      </div>
    </div>
  )
}
