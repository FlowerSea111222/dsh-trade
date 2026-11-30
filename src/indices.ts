/**
 * 全球指数条的数据面（宿主半）。
 *
 * 连接器的 `/dshtrading/api/tickers` 在美股指数上依赖 Yahoo（本机直连 403、代理常常没开），
 * 而 A 股/港股指数又只需一条轻量快照。这里独立取数，不碰连接器：
 *
 * - 腾讯 `qt.gtimg.cn`（GBK）：沪/深/创业板/沪深300/科创50/恒指/恒生科技/道指/纳指/标普500/纳指100/富时100
 * - 新浪 `hq.sinajs.cn`（GBK）：日经225、德国DAX（腾讯没有这两个代码）
 *
 * 每条都带「交易中 / 盘前 / 午间休市 / 已收盘」，按时段表（CST 分钟）与周末判定。
 */

export type IndexMarket = 'cn' | 'hk' | 'us' | 'jp' | 'de' | 'uk'

export interface IndexDef {
  id: string
  name: string
  market: IndexMarket
  source: 'tencent' | 'sina'
}

export const INDEX_CATALOG: IndexDef[] = [
  { id: 'sh000001', name: '上证指数', market: 'cn', source: 'tencent' },
  { id: 'sz399001', name: '深证成指', market: 'cn', source: 'tencent' },
  { id: 'sz399006', name: '创业板指', market: 'cn', source: 'tencent' },
  { id: 'sh000300', name: '沪深300', market: 'cn', source: 'tencent' },
  { id: 'sh000688', name: '科创50', market: 'cn', source: 'tencent' },
  { id: 'hkHSI', name: '恒生指数', market: 'hk', source: 'tencent' },
  { id: 'hkHSTECH', name: '恒生科技', market: 'hk', source: 'tencent' },
  { id: 'usDJI', name: '道琼斯', market: 'us', source: 'tencent' },
  { id: 'usIXIC', name: '纳斯达克', market: 'us', source: 'tencent' },
  { id: 'usINX', name: '标普500', market: 'us', source: 'tencent' },
  { id: 'usNDX', name: '纳斯达克100', market: 'us', source: 'tencent' },
  { id: 'int_nikkei', name: '日经225', market: 'jp', source: 'sina' },
  { id: 'int_dax30', name: '德国DAX', market: 'de', source: 'sina' },
  { id: 'ukUKX', name: '富时100', market: 'uk', source: 'tencent' },
]

export type IndexStatus = 'trading' | 'pre' | 'lunch' | 'closed'

export interface IndexQuote {
  id: string
  name: string
  market: IndexMarket
  price: number
  change: number
  pct: number
  status: IndexStatus
}

export interface IndexPayload {
  ok: true
  asOf: number
  rows: IndexQuote[]
}

const TENCENT = 'https://qt.gtimg.cn/q='
const SINA = 'https://hq.sinajs.cn/rn=1&list='
const CACHE_MS = 20_000

/** 各市场的本地时区：状态按当地钟点判定，夏令时由 Intl 自动处理。 */
const MARKET_TZ: Record<IndexMarket, string> = {
  cn: 'Asia/Shanghai',
  hk: 'Asia/Hong_Kong',
  us: 'America/New_York',
  jp: 'Asia/Tokyo',
  de: 'Europe/Berlin',
  uk: 'Europe/London',
}

/** 时段表：当地分钟数的 [起, 止)；跨零点用两段。 */
interface Session {
  pre?: [number, number][]
  trading: [number, number][]
  lunch?: [number, number]
}

const SESSIONS: Record<IndexMarket, Session> = {
  cn: { pre: [[555, 570]], trading: [[570, 690], [780, 900]], lunch: [690, 780] },
  hk: { pre: [[540, 570]], trading: [[570, 720], [780, 960]], lunch: [720, 780] },
  us: { pre: [[240, 570]], trading: [[570, 960]] },
  jp: { trading: [[540, 690], [750, 900]], lunch: [690, 750] },
  de: { trading: [[540, 1050]] },
  uk: { trading: [[480, 990]] },
}

interface Clock {
  weekday: number
  minute: number
}

const WEEKDAY: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }

function marketClock(market: IndexMarket, now: Date): Clock {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: MARKET_TZ[market],
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now)
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? ''
  const weekday = WEEKDAY[get('weekday')] ?? 1
  const hour = Number(get('hour')) % 24
  const minute = Number(get('minute'))
  return { weekday, minute: hour * 60 + minute }
}

function within(window: [number, number], minute: number): boolean {
  const [start, end] = window
  return start <= end ? minute >= start && minute < end : minute >= start || minute < end
}

export function indexStatus(market: IndexMarket, now: Date = new Date()): IndexStatus {
  const { weekday, minute } = marketClock(market, now)
  if (weekday === 0 || weekday === 6) return 'closed'
  const session = SESSIONS[market]
  if (session.trading.some((w) => within(w, minute))) return 'trading'
  if (session.lunch && within(session.lunch, minute)) return 'lunch'
  if (session.pre?.some((w) => within(w, minute))) return 'pre'
  return 'closed'
}

function toNumber(value: string | undefined): number {
  const n = Number(value)
  return Number.isFinite(n) ? n : 0
}

async function getGbk(url: string, referer: string): Promise<string> {
  const response = await fetch(url, {
    headers: { 'user-agent': 'Mozilla/5.0', referer, accept: '*/*' },
  })
  if (!response.ok) throw new Error(`upstream HTTP ${response.status}`)
  const buffer = Buffer.from(await response.arrayBuffer())
  return new TextDecoder('gbk').decode(buffer)
}

function parseTencent(text: string): Map<string, { name: string; price: number; change: number; pct: number }> {
  const out = new Map<string, { name: string; price: number; change: number; pct: number }>()
  const pattern = /v_s_([A-Za-z0-9_]+)="([^"]*)"/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text)) !== null) {
    const id = match[1]
    const fields = match[2].split('~')
    if (fields.length < 6) continue
    const price = toNumber(fields[3])
    if (price <= 0) continue
    out.set(id, { name: fields[1], price, change: toNumber(fields[4]), pct: toNumber(fields[5]) })
  }
  return out
}

function parseSina(text: string): Map<string, { name: string; price: number; change: number; pct: number }> {
  const out = new Map<string, { name: string; price: number; change: number; pct: number }>()
  const pattern = /var hq_str_([a-z0-9_]+)="([^"]*)"/g
  let match: RegExpExecArray | null
  while ((match = pattern.exec(text)) !== null) {
    const id = match[1]
    const fields = match[2].split(',')
    if (fields.length < 4) continue
    const price = toNumber(fields[1])
    if (price <= 0) continue
    out.set(id, { name: fields[0], price, change: toNumber(fields[2]), pct: toNumber(fields[3]) })
  }
  return out
}

let cache: { at: number; payload: IndexPayload } | null = null

export async function fetchIndices(now: Date = new Date()): Promise<IndexPayload> {
  if (cache && now.getTime() - cache.at < CACHE_MS) return cache.payload

  const tencentIds = INDEX_CATALOG.filter((d) => d.source === 'tencent').map((d) => d.id)
  const sinaIds = INDEX_CATALOG.filter((d) => d.source === 'sina').map((d) => d.id)

  const [tencentMap, sinaMap] = await Promise.all([
    tencentIds.length
      ? getGbk(TENCENT + tencentIds.map((id) => `s_${id}`).join(','), 'https://gu.qq.com/')
          .then(parseTencent)
          .catch(() => new Map())
      : Promise.resolve(new Map()),
    sinaIds.length
      ? getGbk(SINA + sinaIds.join(','), 'https://finance.sina.com.cn/')
          .then(parseSina)
          .catch(() => new Map())
      : Promise.resolve(new Map()),
  ])

  const rows: IndexQuote[] = []
  for (const def of INDEX_CATALOG) {
    const quote = (def.source === 'tencent' ? tencentMap : sinaMap).get(def.id)
    if (!quote) continue
    rows.push({
      id: def.id,
      name: def.name,
      market: def.market,
      price: quote.price,
      change: quote.change,
      pct: quote.pct,
      status: indexStatus(def.market, now),
    })
  }
  if (rows.length === 0) throw new Error('index upstream returned no quotes')

  const payload: IndexPayload = { ok: true, asOf: now.getTime(), rows }
  cache = { at: now.getTime(), payload }
  return payload
}

export function clearIndexCache(): void {
  cache = null
}
