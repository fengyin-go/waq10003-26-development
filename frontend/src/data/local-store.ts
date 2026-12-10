import { seedRowsFor } from './seed'
import type { EntryRow } from './types'

// 本地持久化：数据放在 localStorage 里，刷新、关掉再打开都还在。
// 每个模块单独读写：打开坐标转换不必解析投影参数里几千条历史旧版。
const LEGACY_KEY = 'survey-station:entries'
const MODULE_PREFIX = 'survey-station:entries:'

export const MODULE_KEYS = [
  'cpoint', 'leveling', 'traverse_st', 'gnss', 'tsreading', 'benchmark', 'monument',
  'adjustment', 'transform', 'errorbudget', 'calibration', 'observset', 'networkadj',
  'datum', 'projection', 'sketchbook', 'qacheck', 'datapack',
]

function canUseStorage(): boolean {
  return typeof window !== 'undefined' && !!window.localStorage
}

let legacyCache: Record<string, EntryRow[]> | null | undefined

function readLegacy(): Record<string, EntryRow[]> | null {
  if (legacyCache !== undefined) return legacyCache
  legacyCache = null
  if (!canUseStorage()) return null
  const raw = window.localStorage.getItem(LEGACY_KEY)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as Record<string, EntryRow[]>
    legacyCache = parsed && typeof parsed === 'object' ? parsed : null
  } catch {
    legacyCache = null
  }
  return legacyCache
}

function readModule(key: string): EntryRow[] | null {
  if (!canUseStorage()) return null
  const raw = window.localStorage.getItem(MODULE_PREFIX + key)
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as EntryRow[]
    return Array.isArray(parsed) ? parsed : null
  } catch {
    return null
  }
}

const cache = new Map<string, EntryRow[]>()

function getModule(key: string): EntryRow[] {
  const cached = cache.get(key)
  if (cached) return cached
  const stored = readModule(key)
  if (stored) {
    cache.set(key, stored)
    return stored
  }
  const legacy = readLegacy()
  if (legacy && Array.isArray(legacy[key])) {
    cache.set(key, legacy[key])
    // 迁移后按模块落盘，旧格式保留读取兼容。
    if (canUseStorage()) window.localStorage.setItem(MODULE_PREFIX + key, JSON.stringify(legacy[key]))
    return legacy[key]
  }
  const seeded = seedRowsFor(key)
  cache.set(key, seeded)
  return seeded
}

export function allRows(): Record<string, EntryRow[]> {
  const rows: Record<string, EntryRow[]> = {}
  for (const key of MODULE_KEYS) rows[key] = getModule(key)
  return rows
}

export function listRows(key: string): EntryRow[] {
  return getModule(key)
}

export function saveRows(key: string, rows: EntryRow[]): void {
  cache.set(key, rows)
  if (canUseStorage()) {
    window.localStorage.setItem(MODULE_PREFIX + key, JSON.stringify(rows))
  }
}

export function resetRows(key: string): EntryRow[] {
  const rows = seedRowsFor(key)
  saveRows(key, rows)
  return rows
}

export function resetAllRows(): void {
  for (const key of MODULE_KEYS) resetRows(key)
}

export function storageKey(): string {
  return MODULE_PREFIX
}

export function rawStorageKey(): string {
  return LEGACY_KEY
}
