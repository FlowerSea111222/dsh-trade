/**
 * 中栏当前视图的共享状态（2026-11-29 大盘云图落地时抽出）。
 *
 * 原实现把「当前视图」放在 MiddleStage 的 useState 里——外部（例如云图点选一只票
 * 想直接跳到行情）改不动。抽成模块级 observable 后，任何中栏视图都能
 * `switchStageView('quote')`；持久化键沿用 `dshtrading.stage.v1`，老用户的选择
 * 不会被重置。净化规则不变：持久化值指向未注册视图（插件卸载）时回落 `quote`。
 */
import { readJson, writeJson } from './store.ts'
import { stageViews } from './stage-views.ts'

const STAGE_KEY = 'dshtrading.stage.v1'

let current: unknown = readJson<unknown>(STAGE_KEY, 'quote')
const listeners = new Set<() => void>()

function sanitize(raw: unknown): string {
  return typeof raw === 'string' && stageViews.get(raw) !== undefined ? raw : 'quote'
}

export function getStageView(): string {
  return sanitize(current)
}

export function switchStageView(view: string): void {
  const next = sanitize(view)
  if (next === sanitize(current)) return
  current = next
  writeJson(STAGE_KEY, next)
  for (const listener of listeners) listener()
}

export function subscribeStageView(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}
