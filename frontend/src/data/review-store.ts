import type { ReviewBatch } from './types'

// 复核批次与坐标转换交付记录独立持久化，与业务台账分开。
const BATCH_KEY = 'survey-station:review-batches'
const DELIVERY_KEY = 'survey-station:transform-deliveries'

function canUseStorage(): boolean {
  return typeof window !== 'undefined' && !!window.localStorage
}

function readJson<T>(key: string, fallback: T): T {
  if (!canUseStorage()) return fallback
  const raw = window.localStorage.getItem(key)
  if (!raw) return fallback
  try {
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

let batchCache: ReviewBatch[] | null = null

export function allBatches(): ReviewBatch[] {
  if (batchCache === null) {
    batchCache = readJson<ReviewBatch[]>(BATCH_KEY, [])
  }
  return batchCache
}

export function saveBatches(batches: ReviewBatch[]): void {
  batchCache = batches
  if (canUseStorage()) {
    window.localStorage.setItem(BATCH_KEY, JSON.stringify(batches))
  }
}

export function batchesForRows(rowIds: number[]): ReviewBatch[] {
  const wanted = new Set(rowIds)
  return allBatches().filter((batch) => batch.versions.some((version) => wanted.has(version.rowId)))
}

export function latestBatchForRows(rowIds: number[]): ReviewBatch | null {
  const batches = batchesForRows(rowIds).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
  return batches[0] ?? null
}

export type DeliverySnapshot = {
  transformId: number
  grid: '西格网' | '东格网'
  coordinate: number
  batchId: string
  batchCreatedAt: string
  versions: string
  status: '已确认'
  at: string
}

let deliveryCache: DeliverySnapshot[] | null = null

export function allDeliveries(): DeliverySnapshot[] {
  if (deliveryCache === null) deliveryCache = readJson<DeliverySnapshot[]>(DELIVERY_KEY, [])
  return deliveryCache
}

export function deliveryFor(transformId: number): DeliverySnapshot | null {
  return allDeliveries().find((item) => item.transformId === transformId) ?? null
}

export function saveDelivery(snapshot: DeliverySnapshot): void {
  const next = [...allDeliveries().filter((item) => item.transformId !== snapshot.transformId), snapshot]
  deliveryCache = next
  if (canUseStorage()) {
    window.localStorage.setItem(DELIVERY_KEY, JSON.stringify(next))
  }
}

export type DeliveryDraft = {
  transformId: number
  grid: '西格网' | '东格网'
  batchId: string
  coordinate: number
  at: string
}

const DRAFT_KEY = 'survey-station:transform-delivery-drafts'
let draftCache: DeliveryDraft[] | null = null

export function allDrafts(): DeliveryDraft[] {
  if (draftCache === null) draftCache = readJson<DeliveryDraft[]>(DRAFT_KEY, [])
  return draftCache
}

export function draftFor(transformId: number): DeliveryDraft | null {
  return allDrafts().find((item) => item.transformId === Number(transformId)) ?? null
}

export function saveDraft(draft: DeliveryDraft): void {
  const next = [...allDrafts().filter((item) => item.transformId !== draft.transformId), draft]
  draftCache = next
  if (canUseStorage()) window.localStorage.setItem(DRAFT_KEY, JSON.stringify(next))
}

export function clearedDraft(batchId: string): void {
  const next = allDrafts().filter((item) => item.batchId !== batchId)
  draftCache = next
  if (canUseStorage()) window.localStorage.setItem(DRAFT_KEY, JSON.stringify(next))
}

export function resetReviewStore(): void {
  batchCache = []
  draftCache = []
  deliveryCache = []
  if (canUseStorage()) {
    window.localStorage.removeItem(BATCH_KEY)
    window.localStorage.removeItem(DELIVERY_KEY)
    window.localStorage.removeItem(DRAFT_KEY)
  }
}

export function storageKeys() {
  return { batches: BATCH_KEY, deliveries: DELIVERY_KEY }
}
