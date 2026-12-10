<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate">
          登记{{ meta.entity }}
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.exportLabel || meta.name + '清单' }}
        </button>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <div class="table-scroll"><table class="data-table">
      <thead>
        <tr>
          <th v-if="meta.batchReview" class="select-cell">选择</th>
          <th v-for="column in visibleFields" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th>可执行动作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="String(row.id)" :data-testid="`row-${row.id}`" :data-status="String(row.status)">
          <td v-if="meta.batchReview" class="select-cell">
            <input
              type="checkbox"
              :data-testid="`select-${row.id}`"
              :checked="selectedIds.includes(Number(row.id))"
              :disabled="!canSelect(row)"
              @change="toggleSelect(row, ($event.target as HTMLInputElement).checked)"
            />
          </td>
          <td v-for="column in visibleFields" :key="column">{{ row[column] ?? '—' }}</td>
          <td>{{ row.status }}</td>
          <td class="row-actions">
            <button
              v-for="action in meta.actions"
              :key="action"
              class="link"
              type="button"
              :data-testid="`action-${row.id}-${action}`"
              @click="runAction(action, row)"
            >
              {{ action }}
            </button>
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="visibleFields.length + (meta.batchReview ? 3 : 2)" class="empty-state">
            暂无{{ meta.name }}数据，可先登记{{ meta.entity }}
          </td>
        </tr>
      </tbody>
    </table></div>

    <div v-if="meta.pageSize && total > meta.pageSize" class="pager" data-testid="pager">
      <button class="btn ghost" type="button" data-testid="page-prev" :disabled="page <= 1" @click="goPage(page - 1)">
        上一页
      </button>
      <span class="pager-info" data-testid="page-info">第 {{ page }} / {{ pageCount }} 页 · 共 {{ total }} 条</span>
      <button class="btn ghost" type="button" data-testid="page-next" :disabled="page >= pageCount" @click="goPage(page + 1)">
        下一页
      </button>
    </div>

    <BatchReviewPanel
      v-if="meta.batchReview"
      ref="reviewPanel"
      :rows="availableRows"
      :batches="batches"
      :selected-ids="selectedIds"
      @update:selected-ids="applySelection"
      @changed="reload"
    />

    <ReviewMatrix v-if="meta.batchReview" ref="reviewMatrix" />

    <section v-if="meta.delivery" class="delivery-block" data-testid="delivery-block">
      <div class="delivery-open">
        <span>打开原待办办理交付：</span>
        <select v-model.number="deliveryTarget" data-testid="delivery-target">
          <option v-for="row in rows.filter(isSharedEdgeRow)" :key="String(row.id)" :value="Number(row.id)">
            {{ row['登记编号'] }} · {{ row.status }}
          </option>
        </select>
        <button
          class="btn primary"
          type="button"
          data-testid="delivery-open"
          :disabled="!deliveryTarget"
          @click="openDelivery"
        >
          办理共边定位成果
        </button>
      </div>
      <p v-if="deliveryHint" class="result-line error-text" data-testid="delivery-hint">{{ deliveryHint }}</p>
      <p v-if="deliveryNote" class="result-line ok-text" data-testid="delivery-note">{{ deliveryNote }}</p>
      <TransformDelivery v-if="deliveryOpen" ref="deliveryPanel" @delivered="onDelivered" />
      <p class="panel-tip">两侧 E26 均复核通过后才能办结；未通过时请到「投影参数」原批补交。</p>
    </section>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <label v-for="field in createFields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input v-model="createValues[field]" :data-testid="`create-${field}`" :required="meta.fields.slice(0, 3).includes(field)" />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="showCreate = false">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span>共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'

import {
  createEntry,
  downloadEntries,
  getEntries,
  isSharedEdgeRow,
  listEntries,
  listReviewBatches,
  moduleMeta,
  runAction as applyAction,
  statusCounts,
} from '@/api/local-service'
import type { EntryRow, ReviewBatch } from '@/data/types'
import { canJoinBatch } from '@/domain/projection-review'
import BatchReviewPanel from './BatchReviewPanel.vue'
import ReviewMatrix from './ReviewMatrix.vue'
import TransformDelivery from './TransformDelivery.vue'

const props = defineProps<{ moduleKey: string }>()
const meta = moduleMeta(props.moduleKey)
const rows = ref<EntryRow[]>([])
const total = ref(0)
const page = ref(1)
const errorMessage = ref('')
const filters = ref<Record<string, string>>({})
const filterFields = meta.filterFields ?? meta.fields.slice(0, 3)
const createFields = meta.createFields ?? meta.fields.slice(0, 3)
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
const counts = ref<Record<string, number>>({})
const batches = ref<ReviewBatch[]>([])
const selectedIds = ref<number[]>([])
const selectionRows = ref<EntryRow[]>([])
const availableRows = computed(() =>
  meta.batchReview
    ? getEntries(meta.key, rows.value.filter((row) => canSelect(row)).map((row) => Number(row.id)))
    : rows.value,
)
const reviewPanel = ref<InstanceType<typeof BatchReviewPanel> | null>(null)
const reviewMatrix = ref<InstanceType<typeof ReviewMatrix> | null>(null)
const deliveryTarget = ref<number>(0)
const deliveryOpen = ref(false)
const deliveryHint = ref('')
const deliveryNote = ref('')
const deliveryPanel = ref<InstanceType<typeof TransformDelivery> | null>(null)

const pageSize: number | undefined = meta.pageSize
const pageCount = computed(() => (pageSize ? Math.max(1, Math.ceil(total.value / pageSize)) : 1))

const stats = computed(() => [
  { label: meta.metrics[0], value: total.value },
  { label: meta.metrics[1], value: counts.value[meta.statuses[1]] ?? 0 },
  {
    label: meta.metrics[2],
    value: counts.value[meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1]] ?? 0,
  },
])
const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: counts.value[status] ?? 0,
  })),
)

const visibleFields = computed(() => {
  if (meta.key === 'projection') return ['投影名称', '中央子午线', '登记编号', '生效版本', '负责人', '附注']
  return meta.fields
})



function canSelect(row: EntryRow): boolean {
  if (String(row.status) === '已确认') return false
  if (meta.batchReview && !isRegisteredForBatch(row)) return false
  if (meta.batchReview && batches.value.length && joinsExistingBatch(row)) return false
  return true
}

function joinsExistingBatch(row: EntryRow): boolean {
  const id = Number(row.id)
  return batches.value.some((batch) => batch.versions.some((version) => version.rowId === id))
}

function isRegisteredForBatch(row: EntryRow): boolean {
  return canJoinBatch(String(row['登记编号'] ?? ''))
}

const registeredForBatch = isRegisteredForBatch

function toggleSelect(row: EntryRow, checked: boolean) {
  const id = Number(row.id)
  if (checked) {
    if (!canSelect(row) || selectedIds.value.includes(id)) return
    applySelection([...selectedIds.value, id])
  } else {
    applySelection(selectedIds.value.filter((value) => value !== id))
  }
}

function applySelection(ids: number[]) {
  const allowed = new Set(getEntries(meta.key, ids).filter(canSelect).map((row) => Number(row.id)))
  const next = ids.filter((id) => allowed.has(id))
  if (next.length === selectedIds.value.length && next.every((id, index) => id === selectedIds.value[index])) return
  selectedIds.value = next
  selectionRows.value = getEntries(meta.key, next)
}

function resetFilters() {
  filters.value = {}
  page.value = 1
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function openCreate() {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  showCreate.value = true
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    showCreate.value = false
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  if (meta.delivery && action === '确认记录' && isSharedEdgeRow(row)) {
    deliveryTarget.value = Number(row.id)
    deliveryOpen.value = false
    openDelivery()
    return
  }
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

function openDelivery() {
  deliveryHint.value = ''
  deliveryNote.value = ''
  deliveryOpen.value = true
  void reload().then(() => {
    const targetRow = rows.value.find((row) => Number(row.id) === deliveryTarget.value)
    deliveryPanel.value?.setTarget(
      deliveryTarget.value,
      targetRow ? `${targetRow['登记编号']}（${targetRow['转换参数']}）` : '',
    )
    if (!deliveryTarget.value) deliveryHint.value = '请选择要办理的原待办'
  })
}

function onDelivered(resultMessage: string, transformId: number) {
  // 交付只改这一笔原单：就地更新台账行，避免整表重取与重排。
  deliveryHint.value = ''
  deliveryNote.value = resultMessage.split('（复核批次')[0]
  const updated = getEntries(meta.key, [transformId])[0]
  const index = rows.value.findIndex((row) => Number(row.id) === transformId)
  // 只替换这一行，表格其余行保持原对象，避免整表重绘。
  if (updated && index >= 0) rows.value[index] = updated
  counts.value = statusCounts(meta.key)
}

function goPage(target: number) {
  if (target < 1 || target > pageCount.value) return
  page.value = target
  void reload()
}

let requestNumber = 0
async function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  try {
    const payload = await listEntries(meta.key, filters.value, page.value)
    if (current !== requestNumber) return
    rows.value = payload.items
    total.value = payload.total
    page.value = payload.page
    counts.value = statusCounts(meta.key)
    if (meta.batchReview) {
      batches.value = listReviewBatches()
      selectionRows.value = getEntries(meta.key, selectedIds.value)
      reviewMatrix.value?.refresh()
    }
    if (meta.delivery) {
      const edgeRows = payload.items.filter(isSharedEdgeRow)
      if (!edgeRows.some((row) => Number(row.id) === deliveryTarget.value)) {
        const open = edgeRows.find((row) => String(row.status) !== '已确认') ?? edgeRows[0]
        deliveryTarget.value = open ? Number(open.id) : 0
      }
    }
  } catch (error) {
    if (current === requestNumber) errorMessage.value = error instanceof Error ? error.message : '业务列表读取失败'
  }
}

onMounted(() => {
  if (meta.delivery) deliveryTarget.value = 0
  void reload()
})
</script>
