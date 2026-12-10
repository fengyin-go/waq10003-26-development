<template>
  <section class="review-matrix" data-testid="review-matrix">
    <div class="matrix-head">
      <div>
        <strong>本批复核结论</strong>
        <p class="matrix-tip">逐条可查勾选的登记号、版次与实际核过的控制点；补交只记原批缺失的点。</p>
      </div>
      <button class="btn ghost" type="button" data-testid="review-refresh" @click="refresh">只读复核结论</button>
    </div>

    <div v-if="!batches.length" class="matrix-empty" data-testid="review-empty">
      尚无复核批次。请在下方台账勾选本次收到的版次，一次提交试算报告。
    </div>

    <article v-for="batch in batches" :key="batch.id" class="batch-card" :data-testid="`review-batch-${batch.id}`">
      <header class="batch-head">
        <span class="batch-id">{{ batch.id }}</span>
        <span class="batch-meta">{{ batch.createdAt }} · {{ batch.complete ? '全部通过' : '待补' }}</span>
      </header>
      <div class="matrix-scroll">
        <table class="review-table">
          <thead>
            <tr>
              <th>格网</th>
              <th>登记号 / 版次</th>
              <th>控制点</th>
              <th>下发核对值</th>
              <th>报告核对值</th>
              <th>结论</th>
              <th>报告</th>
            </tr>
          </thead>
          <tbody>
            <tr
              v-for="version in batch.versions"
              :key="`${batch.id}-${version.rowId}`"
              :data-testid="`review-version-${batch.id}-${version.registration}-${version.version}`"
            >
              <td>{{ version.grid }}</td>
              <td>{{ version.registration }} {{ version.version }}</td>
              <td>
                <ul class="point-list">
                  <li
                    v-for="point in version.points"
                    :key="point.key"
                    :data-testid="`review-point-${batch.id}-${version.registration}-${version.version}-${point.point}`"
                    :class="point.passed ? 'point-pass' : 'point-fail'"
                  >
                    {{ point.point }}（{{ point.area }}）
                  </li>
                </ul>
              </td>
              <td>
                <ul class="point-list">
                  <li v-for="point in version.points" :key="point.key">{{ point.expected.toFixed(3) }}</li>
                </ul>
              </td>
              <td>
                <ul class="point-list">
                  <li v-for="point in version.points" :key="point.key">
                    {{ point.actual === null ? '—' : point.actual.toFixed(3) }}
                  </li>
                </ul>
              </td>
              <td>{{ version.status }}</td>
              <td>
                <span v-for="rid in version.reportIds" :key="rid" class="report-chip">{{ rid }}</span>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="batch.missing.length" class="missing-block" :data-testid="`review-missing-${batch.id}`">
        <strong>原批仍缺：</strong>
        <span
          v-for="item in batch.missing"
          :key="`${item.registration}-${item.version}-${item.point}`"
          class="missing-chip"
          :data-testid="`review-missing-${batch.id}-${item.registration}-${item.version}-${item.point}`"
        >
          {{ item.registration }} {{ item.version }} 的 {{ item.point }}：{{ item.reason }}
        </span>
      </div>

      <div class="report-log">
        <details v-for="report in batch.reports" :key="report.id" :data-testid="`review-report-${batch.id}-${report.id}`">
          <summary>{{ report.id }} · {{ report.kind }} · {{ report.at }}</summary>
          <p v-for="sel in report.selections" :key="`${sel.registration}-${sel.version}`">
            {{ sel.grid }} {{ sel.registration }} {{ sel.version }}：{{ sel.points.join('、') }}
          </p>
        </details>
      </div>
    </article>
  </section>
</template>

<script setup lang="ts">
import { onMounted, ref } from 'vue'

import { listReviewBatches } from '@/api/local-service'
import type { ReviewBatch } from '@/data/types'

const batches = ref<ReviewBatch[]>([])

function refresh() {
  batches.value = listReviewBatches()
}

onMounted(refresh)

defineExpose({ refresh })
</script>
