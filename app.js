'use strict';

let DATA = null;
let HOT_HISTORY = null;
let LIVE_DATA = null;
let MARKET_STATE = null;
let MARKET_CHART = null;
let REVIEW_DATES = [];
let REVIEW_TOUCHED = false;
let HOT_RANK_DATES = [];
let HOT_RANK_CHART = null;
const CANDIDATE_PACK_CACHE = new Map();
const LOCAL_CONTROL_MODE = (
  window.location.protocol === 'http:'
  && ['127.0.0.1', 'localhost'].includes(window.location.hostname)
);
const MAINTENANCE_API = LOCAL_CONTROL_MODE
  ? window.location.origin.replace(/\/+$/, '')
  : null;
const MAINTENANCE_ACTIVE = new Set([
  'queued', 'scanning', 'synchronizing', 'finalizing',
]);
let maintenanceTimer = null;
let operationsTimer = null;
let operationsInFlight = false;
let paperTimer = null;
let paperInFlight = false;
let PAPER_STATE = null;

const $ = (selector) => document.querySelector(selector);
const finiteNumber = (value) =>
  value !== null && value !== '' && Number.isFinite(Number(value));
const pct = (value) => finiteNumber(value)
  ? `${(Number(value) * 100).toFixed(2)}%`
  : '--';
const signedPct = (value) => finiteNumber(value)
  ? `${Number(value) > 0 ? '+' : ''}${(Number(value) * 100).toFixed(2)}%`
  : '--';
const buyGainLabel = value => finiteNumber(value)
  ? `买 ${signedPct(value)}` : '买入';
const sellGainLabel = (value, simulated = false) =>
  finiteNumber(value)
    ? `${simulated ? '模拟卖' : '卖'} ${signedPct(value)}`
    : simulated ? '模拟卖出' : '卖出';
const money = (value) => Number.isFinite(Number(value))
  ? Number(value).toLocaleString('zh-CN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })
  : '--';
const compactCny = (value) => {
  if (!finiteNumber(value)) return '--';
  const amount = Number(value);
  const absolute = Math.abs(amount);
  if (absolute >= 1e8) return `${(amount / 1e8).toFixed(2)}亿元`;
  return `${(amount / 1e4).toFixed(2)}万元`;
};
const tone = (value) => Number(value) > 0
  ? 'profit'
  : Number(value) < 0 ? 'loss' : '';
const dateTime = (value) => {
  if (!value) return '--';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString('zh-CN', { hour12: false });
};
const dayText = (value) => {
  const digits = String(value || '').replaceAll('-', '');
  return /^\d{8}$/.test(digits)
    ? `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6)}`
    : String(value || '--');
};
const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));

const repairDayCount = (payload) => {
  const before = payload?.before || {};
  return new Set([
    ...(before.minute_repair_days || []),
    ...(before.derivative_repair_days || []),
  ]).size;
};

function renderMaintenance(payload, unavailable = false) {
  const button = $('#repair-data');
  const status = $('#repair-status');
  if (!button || !status) return;
  const state = unavailable ? 'unavailable' : (payload?.status || 'idle');
  const running = MAINTENANCE_ACTIVE.has(state);
  button.disabled = running;
  button.querySelector('span:last-child').textContent =
    running ? '更新中' : '补缺数据';
  status.className = 'repair-status';
  if (unavailable) {
    status.textContent = '仅运行主机可操作';
    return;
  }
  if (running) {
    const labels = {
      queued: '任务已提交',
      scanning: '正在扫描缺口',
      synchronizing: '正在补采缺失数据',
      finalizing: '正在校验并发布',
    };
    status.textContent = `${labels[state]} · ${
      dateTime(payload.updated_at)}`;
    status.classList.add('running');
    return;
  }
  if (state === 'failed') {
    status.textContent = `补全失败 · ${dateTime(payload.finished_at)}`;
    status.title = payload.error || '';
    status.classList.add('error');
    return;
  }
  if (state === 'ready') {
    const count = repairDayCount(payload);
    status.textContent = payload.result === 'already_complete'
      ? `数据完整 · ${dateTime(payload.finished_at)}`
      : `已补全 ${count} 个交易日 · ${dateTime(payload.finished_at)}`;
    status.classList.add('ready');
    return;
  }
  status.textContent = '可扫描最近300个交易日';
}

async function loadMaintenance() {
  if (!LOCAL_CONTROL_MODE) return;
  clearTimeout(maintenanceTimer);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  try {
    const response = await fetch(`${MAINTENANCE_API}/maintenance/status`, {
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json();
    renderMaintenance(payload);
    if (MAINTENANCE_ACTIVE.has(payload.status)) {
      maintenanceTimer = setTimeout(loadMaintenance, 3000);
    }
  } catch (_error) {
    renderMaintenance(null, true);
  } finally {
    clearTimeout(timeout);
  }
}

async function repairMissingData() {
  if (!LOCAL_CONTROL_MODE) return;
  const button = $('#repair-data');
  button.disabled = true;
  $('#repair-status').textContent = '正在提交任务';
  try {
    const response = await fetch(`${MAINTENANCE_API}/maintenance/repair`, {
      method: 'POST',
      cache: 'no-store',
    });
    const payload = await response.json();
    if (!response.ok) {
      throw new Error(payload.error || `HTTP ${response.status}`);
    }
    renderMaintenance(payload.maintenance);
    maintenanceTimer = setTimeout(loadMaintenance, 1000);
  } catch (error) {
    const status = $('#repair-status');
    status.textContent = `启动失败 · ${error.message}`;
    status.className = 'repair-status error';
    button.disabled = false;
  }
}

function kpi(label, value, note = '', className = '') {
  return `<article class="kpi"><span>${escapeHtml(label)}</span>` +
    `<strong class="${className}">${escapeHtml(value)}</strong>` +
    `<small>${escapeHtml(note)}</small></article>`;
}

function renderOperations(payload) {
  const panel = $('#operations-panel');
  if (!panel) return;
  panel.hidden = false;
  if (!payload || payload.schema !== 'awakening-daily-review-v1') {
    $('#operations-status').textContent = '状态不可读取';
    $('#operations-status').className = 'status error';
    $('#operations-summary').textContent = '本机服务未返回验收记录，请检查运行主机。';
    $('#operations-updated').textContent = '--';
    $('#operations-checks').textContent = '';
    $('#comparison-kpis').textContent = '';
    $('#comparison-notice').textContent = '';
    $('#comparison-trades').textContent = '';
    return;
  }
  const labels = { preopen: '盘前', intraday: '盘中', settling: '收盘整理',
    postclose: '盘后', closed: '休市' };
  const state = $('#operations-status');
  state.textContent = payload.status === 'passed' ? '全部验收通过'
    : payload.status === 'attention' ? `${payload.overdue_count}项待处理`
      : '按时间等待后续作业';
  state.className = `status ${payload.status === 'attention' ? 'error'
    : payload.status === 'passed' ? 'ready' : ''}`;
  $('#operations-updated').textContent = dateTime(payload.generated_at);
  const period = payload.operating_period || {};
  const readiness = payload.preflight_readiness || {};
  const readinessText = value => value === true ? '通过' : value === false ? '未通过' : '无记录';
  const sources = payload.market_sources || {};
  const overdue = (payload.checks || []).filter(row =>
    ['overdue', 'recovered_late'].includes(row.status));
  $('#operations-summary').textContent = [
    `${dayText(payload.date)} · ${labels[period.phase] || '--'}`,
    `应有完整行情截至 ${dayText(period.expected_market_day)}`,
    `worker最后记录 ${dateTime(payload.last_worker_update)}`,
    `盘前${DATA?.system_profile?.strategy === 'falcon' ? '猎鹰' : '擒龙'} ${
      readinessText(readiness[DATA?.system_profile?.strategy === 'falcon' ? 'falcon_v2' : 'qinlong_v555'])}；历史覆盖 ${
      readinessText(payload.preflight_market_archive_ready)}；完整归档 ${
      readinessText(payload.preflight_archive_ready)}`,
    `日线库截至 ${dayText(sources.through_day)}，权威来源占比 ${
      pct(sources.authoritative_ratio)}`,
    overdue.length ? `待处理：${overdue.map(row => row.label).join('、')}`
      : '当前无超时项',
  ].join(' ｜ ');
  const checkLabels = { passed: '通过', overdue: '超时或证据不足',
    recovered_late: '已恢复，但完成晚于截止时间', pending: '等待' };
  $('#operations-checks').innerHTML = (payload.checks || []).map(row =>
    `<div class="operations-check ${
      ['overdue', 'recovered_late'].includes(row.status) ? 'error' : ''}">
      <strong>${escapeHtml(row.label)}</strong>
      <span>${escapeHtml(checkLabels[row.status] || row.status)}</span>
      <small>${escapeHtml(row.detail)} · ${escapeHtml(dateTime(row.evidence_at))}</small>
    </div>`).join('');
  const comparison = payload.comparison || {};
  const reconciliation = comparison.reconciliation || {};
  const comparable = comparison.status === 'available';
  $('#comparison-kpis').innerHTML = [
    kpi('自动已实现净利润', money(reconciliation.automatic?.realized_profit),
      '冻结成本的模拟账户', tone(reconciliation.automatic?.realized_profit)),
    kpi('人工已实现净利润', money(reconciliation.manual?.realized_profit),
      '本人回填，使用冻结模拟成本', tone(reconciliation.manual?.realized_profit)),
    kpi('已实现收益差额', comparable ? money(comparison.realized_difference) : '--',
      '人工减自动，不等于人工贡献', tone(comparison.realized_difference)),
    kpi('未归因的已实现差额',
      comparable ? money(comparison.unassigned_realized_difference) : '--',
      '不同选股、日期或股数需要单独复核'),
  ].join('');
  $('#comparison-notice').textContent = [
    !comparable ? '账户口径或账本核对不通过，暂停比较。'
      : !comparison.manual_has_fills ? '人工账户尚无成交回填，当前差额不能用于评价人工决策。' : '',
    comparison.notice || '',
    comparison.fee_basis || '',
    `自动记录 ${dateTime(comparison.automatic_updated_at)}；人工记录 ${
      dateTime(comparison.manual_updated_at)}`,
  ].filter(Boolean).join(' ');
  const matches = comparison.matched_trades || [];
  $('#comparison-trades').innerHTML = `<thead><tr>
    <th>相同交易</th><th>买入 / 卖出日期</th><th>股数</th>
    <th>买入价影响</th><th>卖出价影响</th><th>费用影响</th><th>净差额</th>
    </tr></thead><tbody>${matches.length ? matches.map(row => `<tr>
      <td>${escapeHtml(row.code)}</td><td>${escapeHtml(dayText(row.entry_day))} / ${
        escapeHtml(dayText(row.exit_day))}</td><td>${escapeHtml(row.quantity)}</td>
      ${['entry_price_effect', 'exit_price_effect', 'fee_effect', 'net_difference']
        .map(key => `<td class="${tone(row[key])}">${money(row[key])}</td>`).join('')}
    </tr>`).join('') : '<tr><td colspan="7">尚无可匹配的完整交易，保留未归因差额。</td></tr>'}</tbody>`;
}

async function loadOperations() {
  clearTimeout(operationsTimer);
  if (!LOCAL_CONTROL_MODE || document.hidden || operationsInFlight) return;
  operationsInFlight = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetch(`${MAINTENANCE_API}/operations/status`, {
      cache: 'no-store', signal: controller.signal,
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    renderOperations(await response.json());
  } catch (_error) {
    renderOperations(null);
  } finally {
    clearTimeout(timeout);
    operationsInFlight = false;
    if (!document.hidden) operationsTimer = setTimeout(loadOperations, 60000);
  }
}

const bjtDatetimeLocal = (date = new Date()) => new Intl.DateTimeFormat(
  'sv-SE',
  {
    timeZone: 'Asia/Shanghai',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  },
).format(date).replace(' ', 'T');

const bjtIso = value => value
  ? `${value.length === 16 ? `${value}:00` : value}+08:00`
  : null;

function setPaperStatus(message, error = false) {
  const node = $('#paper-status');
  if (!node) return;
  node.textContent = message;
  node.className = `paper-status ${error ? 'err' : 'ok'}`;
}

function setManualFormDefaults() {
  const value = bjtDatetimeLocal();
  document.querySelectorAll(
    '#manual-account-panel input[name="filled_at"]',
  ).forEach((input) => {
    if (!input.value) input.value = value;
  });
}

function renderPaperAccount(payload, unavailable = false) {
  const panel = $('#manual-account-panel');
  if (!panel || !LOCAL_CONTROL_MODE) return;
  $('#operations-panel').hidden = false;
  panel.hidden = false;
  const connection = $('#paper-connection');
  if (
    unavailable
    || payload?.schema !== 'awakening-v555-paper-api-v5'
    || !payload.manual
  ) {
    PAPER_STATE = null;
    connection.textContent = '不可用';
    connection.className = 'paper-conn offline';
    $('#paper-account-strip').textContent = '人工账本暂时无法读取';
    return;
  }
  PAPER_STATE = payload;
  const account = payload.manual;
  const summary = account.summary || {};
  const positions = account.positions || [];
  const orders = account.orders || [];
  const pending = orders.filter(row => row.status === 'pending');
  const fills = orders.filter(row => row.status === 'filled')
    .sort((left, right) => String(right.filled_at).localeCompare(
      String(left.filled_at),
    ));
  connection.textContent = '已连接';
  connection.className = 'paper-conn online';
  $('#paper-updated').textContent = dateTime(account.updated_at);
  $('#paper-account-strip').innerHTML = [
    `<span>现金 <strong>¥${money(summary.cash ?? account.cash)}</strong></span>`,
    `<span>持仓市值 <strong>¥${money(summary.market_value)}</strong></span>`,
    `<span>总资产 <strong>¥${money(summary.equity)}</strong></span>`,
    `<span>累计收益 <strong class="${tone(summary.total_return)}">${
      signedPct(summary.total_return)}</strong></span>`,
    `<span>费用 <strong>¥${money(summary.fees_paid)}</strong></span>`,
  ].join('');
  const sell = $('#manual-sell-form');
  const sellSelect = sell.elements.code;
  const selected = sellSelect.value;
  sellSelect.innerHTML = positions.length
    ? positions.map(row => `<option value="${escapeHtml(row.code)}">${
      escapeHtml(row.code)} ${escapeHtml(row.name || '')} · ${
      escapeHtml(row.quantity)}股</option>`).join('')
    : '<option value="">当前无持仓</option>';
  if (positions.some(row => row.code === selected)) {
    sellSelect.value = selected;
  }
  [...sell.elements].forEach((field) => {
    if (field.type !== 'datetime-local') field.disabled = !positions.length;
  });
  $('#paper-position-count').textContent = `${positions.length}只`;
  $('#paper-positions').innerHTML = positions.length
    ? `<table><thead><tr><th>股票</th><th>买入时间</th><th>买入价</th>
      <th>股数</th><th>最新标记</th><th>浮动盈亏</th></tr></thead>
      <tbody>${positions.map(row => `<tr>
        <td><strong>${escapeHtml(row.code)}</strong> ${
          escapeHtml(row.name || '')}</td>
        <td>${escapeHtml(dateTime(row.entry_quote_at || row.entry_day))}</td>
        <td>¥${money(row.entry_price)}</td>
        <td>${escapeHtml(row.quantity)}</td>
        <td>¥${money(row.last_price)}</td>
        <td class="${tone(
          Number(row.last_price) * Number(row.quantity)
          - Number(row.entry_notional) - Number(row.entry_fee)
        )}">${money(
          Number(row.last_price) * Number(row.quantity)
          - Number(row.entry_notional) - Number(row.entry_fee)
        )}</td></tr>`).join('')}</tbody></table>`
    : '<div class="paper-empty">当前空仓</div>';
  $('#paper-pending-count').textContent = `${pending.length}笔`;
  $('#paper-orders').innerHTML = pending.length
    ? pending.map(row => `<div class="paper-order" data-order="${
      escapeHtml(row.order_id)}">
      <span class="paper-order-side ${escapeHtml(row.side)}">${
        row.side === 'sell' ? '卖出' : '买入'}</span>
      <span class="paper-order-code">${escapeHtml(row.code)}</span>
      <span class="paper-order-name">${escapeHtml(row.name || '')}</span>
      <span class="paper-order-ref">参考 ¥${money(row.reference_price)}</span>
      <label class="paper-field">实际成交价
        <input data-field="fill-price" type="number" min="0.001"
               step="0.001" value="${escapeHtml(row.reference_price || '')}">
      </label>
      <label class="paper-field">成交时间
        <input data-field="fill-time" type="datetime-local"
               value="${escapeHtml(bjtDatetimeLocal())}">
      </label>
      <button type="button" data-action="fill">确认成交</button>
      <button type="button" class="ghost" data-action="reject">未成交</button>
    </div>`).join('')
    : '<div class="paper-empty">无待确认卖点</div>';
  $('#paper-fill-count').textContent = `${fills.length}笔`;
  $('#paper-fills').innerHTML = `<thead><tr><th>方向</th><th>股票</th>
    <th>成交时间</th><th>成交价</th><th>股数</th><th>费用</th></tr></thead>
    <tbody>${fills.length ? fills.slice(0, 20).map(row => `<tr>
      <td class="${row.side === 'buy' ? 'profit' : 'loss'}">${
        row.side === 'buy' ? '买入' : '卖出'}</td>
      <td>${escapeHtml(row.code)} ${escapeHtml(row.name || '')}</td>
      <td>${escapeHtml(dateTime(row.filled_at))}</td>
      <td>¥${money(row.fill_price)}</td>
      <td>${escapeHtml(row.quantity)}</td>
      <td>¥${money(row.fee)}</td></tr>`).join('')
      : '<tr><td colspan="6">尚无人工成交</td></tr>'}</tbody>`;
  document.querySelectorAll('#paper-orders [data-action]').forEach(
    button => button.addEventListener('click', handlePendingOrder),
  );
  setManualFormDefaults();
}

async function loadPaperState() {
  clearTimeout(paperTimer);
  if (
    !LOCAL_CONTROL_MODE
    || paperInFlight
    || (document.hidden && PAPER_STATE)
  ) return;
  paperInFlight = true;
  try {
    const response = await fetch(`${MAINTENANCE_API}/state`, {
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    renderPaperAccount(await response.json());
  } catch (_error) {
    renderPaperAccount(null, true);
  } finally {
    paperInFlight = false;
    if (!document.hidden) paperTimer = setTimeout(loadPaperState, 60000);
  }
}

async function paperRequest(path, body) {
  const response = await fetch(`${MAINTENANCE_API}${path}`, {
    method: 'POST',
    cache: 'no-store',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`);
  renderPaperAccount(payload);
  const report = payload.report_refresh || {};
  setPaperStatus(
    report.status === 'delivered'
      ? '成交已保存，盘后收益更新已推送'
      : report.status === 'error' || report.status === 'delivery_failed'
        ? '成交已保存，收益更新待核验'
        : '成交已保存',
    ['error', 'delivery_failed'].includes(report.status),
  );
  loadOperations();
  return payload;
}

async function submitManualTrade(event) {
  event.preventDefault();
  const form = event.currentTarget;
  if (!form.reportValidity()) return;
  const fields = new FormData(form);
  const side = form.id === 'manual-buy-form' ? 'buy' : 'sell';
  const quantity = Number(fields.get('quantity'));
  if (side === 'buy' && (!Number.isInteger(quantity) || quantity % 100)) {
    setPaperStatus('买入股数必须为100股的整数倍', true);
    return;
  }
  const body = {
    code: String(fields.get('code') || '').trim(),
    price: Number(fields.get('price')),
    filled_at: bjtIso(String(fields.get('filled_at') || '')),
  };
  if (side === 'buy') {
    body.name = String(fields.get('name') || '').trim();
    body.quantity = quantity;
  }
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = true;
  setPaperStatus('正在保存');
  try {
    await paperRequest(`/manual/${side}`, body);
    form.reset();
    setManualFormDefaults();
  } catch (error) {
    setPaperStatus(`保存失败：${error.message}`, true);
  } finally {
    submit.disabled = (
      side === 'sell'
      && !(PAPER_STATE?.manual?.positions || []).length
    );
  }
}

async function handlePendingOrder(event) {
  const button = event.currentTarget;
  const row = button.closest('.paper-order');
  const orderId = row.dataset.order;
  button.disabled = true;
  try {
    if (button.dataset.action === 'reject') {
      await paperRequest('/manual/reject', {
        order_id: orderId,
        reason: 'manual_not_filled',
      });
      return;
    }
    const price = Number(row.querySelector('[data-field="fill-price"]').value);
    const filledAt = row.querySelector('[data-field="fill-time"]').value;
    if (!Number.isFinite(price) || price <= 0 || !filledAt) {
      throw new Error('请填写实际成交价和时间');
    }
    await paperRequest('/manual/fill', {
      order_id: orderId,
      price,
      filled_at: bjtIso(filledAt),
    });
  } catch (error) {
    setPaperStatus(`处理失败：${error.message}`, true);
  } finally {
    button.disabled = false;
  }
}

async function loadMarketAsset(path) {
  const response = await fetch(
    `${path}?v=${encodeURIComponent(DATA.generated_at)}`,
    {
    cache: 'force-cache',
    },
  );
  if (!response.ok) throw new Error(`行情数据 HTTP ${response.status}`);
  return response.json();
}

async function loadCandidatePack(kind, key) {
  const cacheKey = `${kind}:${key}`;
  if (!CANDIDATE_PACK_CACHE.has(cacheKey)) {
    CANDIDATE_PACK_CACHE.set(
      cacheKey,
      loadMarketAsset(`candidate-market-packs/${kind}/${key}.json`),
    );
  }
  try {
    return await CANDIDATE_PACK_CACHE.get(cacheKey);
  } catch (error) {
    CANDIDATE_PACK_CACHE.delete(cacheKey);
    throw error;
  }
}

async function loadCompressedAsset(path) {
  const response = await fetch(path, { cache: 'force-cache' });
  if (!response.ok) throw new Error(`分钟归档 HTTP ${response.status}`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
    return JSON.parse(new TextDecoder().decode(bytes));
  }
  if (typeof DecompressionStream !== 'function') {
    throw new Error('浏览器不支持gzip分钟归档');
  }
  const stream = new Blob([bytes]).stream()
    .pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).json();
}

const compactDay = value => String(value || '').replaceAll('-', '');
const selectionEntryReturn = (selection, code) => {
  if (Number.isFinite(Number(selection?.entry_return))) {
    return Number(selection.entry_return);
  }
  return DATA.candidate_rows.find(item =>
    item.code === code
    && compactDay(item.day) === compactDay(selection?.day)
  )?.entry_return;
};
const selectionExitDayReturn = (selection, code) => {
  if (Number.isFinite(Number(selection?.exit_day_return))) {
    return Number(selection.exit_day_return);
  }
  return DATA.candidate_rows.find(item =>
    item.code === code
    && compactDay(item.day) === compactDay(selection?.day)
  )?.exit_day_return;
};
const signalLabel = (direction, strength) => {
  const long = Number(direction) === 1;
  return strength === 'weak'
    ? (long ? '涨' : '跌')
    : (long ? '多' : '空');
};
const entryTagClass = (tag) => {
  if (tag === '板块背离') return 'divergence';
  if (tag === '10:00后支撑触达') return 'late-support';
  if (tag === '全天支撑未触达') return 'no-pullback';
  if (tag === '前日涨停' || tag === '前日触板') return 'limit-up';
  return '';
};
const entryTagsHtml = (row) => `
  <span class="entry-tags">${(row.entry_tags || []).map(tag =>
    `<span class="entry-tag ${entryTagClass(tag)}">${escapeHtml(tag)}</span>`
  ).join('')}</span>`;
const EXIT_REASON_LABELS = {
  weakness: '09:35弱势',
  trailing: '最大浮盈回撤',
  trend_break: '趋势破坏',
  maximum_hold: '持仓到期',
  unresolved_exit_total_loss: '退出失败·全损记账',
  sector_t1_close: '次日收盘退出',
  v555_causal_exit: '强势追涨因果退出',
};
const EXIT_REASON_DETAILS = {
  weakness: '09:35当日跌幅≤-1.5%',
  trailing: '从持仓最高价回撤≥7%',
  trend_break: '09:35跌破动态MA5，且个股、市场同时为负',
  maximum_hold: '持仓达到8个交易日',
  unresolved_exit_total_loss: '无法完成退出，按全损记账',
  v555_causal_exit: '强势追涨冻结风险规则触发退出',
};
const exitReasonText = (reason, detailed = false) => {
  const value = String(reason || '');
  if (!value) return '--';
  if (value === 'unresolved_exit_total_loss') {
    return (detailed ? EXIT_REASON_DETAILS : EXIT_REASON_LABELS)[value];
  }
  const labels = detailed ? EXIT_REASON_DETAILS : EXIT_REASON_LABELS;
  return value.split('+').map(item => labels[item] || item).join(' + ');
};

function roundPriceLimit(value) {
  return Math.floor((Number(value) + 1e-8) * 100 + .5) / 100;
}

function stockPriceLimitInfo(previousClose, name = '', prices = {}) {
  const reference = Number(previousClose);
  if (!Number.isFinite(reference) || reference <= 0) return null;
  const high = Number(prices.high);
  const low = Number(prices.low);
  const close = Number(prices.close);
  let rate = /(?:\*ST|ST)/i.test(String(name)) ? .05 : .10;
  const fivePercentUpper = roundPriceLimit(reference * 1.05);
  if (
    rate === .05
    && Number.isFinite(high)
    && high > fivePercentUpper + .0051
  ) {
    rate = .10;
  }
  const upper = roundPriceLimit(reference * (1 + rate));
  const lower = roundPriceLimit(reference * (1 - rate));
  const tolerance = .0051;
  if (
    (Number.isFinite(high) && high > upper + tolerance)
    || (Number.isFinite(low) && low < lower - tolerance)
  ) {
    return {
      rate: null,
      upper: null,
      lower: null,
      unlimited: true,
      hitUp: false,
      hitDown: false,
      closeUp: false,
      closeDown: false,
    };
  }
  return {
    rate,
    upper,
    lower,
    unlimited: false,
    hitUp: Number.isFinite(high) && high >= upper - tolerance,
    hitDown: Number.isFinite(low) && low <= lower + tolerance,
    closeUp: Number.isFinite(close) && close >= upper - tolerance,
    closeDown: Number.isFinite(close) && close <= lower + tolerance,
  };
}

function stockLimitLabel(info) {
  if (!info) return '';
  if (info.unlimited) return '无固定涨跌停价';
  if (info.closeUp) return '封涨停';
  if (info.closeDown) return '封跌停';
  if (info.hitUp && info.hitDown) return '盘中触及涨停和跌停';
  if (info.hitUp) return '盘中触及涨停';
  if (info.hitDown) return '盘中触及跌停';
  return '未触及涨跌停';
}

function renderStockLimitBand(info, day) {
  const node = $('#stock-limit-band');
  if (!info) {
    node.hidden = true;
    node.innerHTML = '';
    return;
  }
  if (info.unlimited) {
    node.hidden = false;
    node.innerHTML = `
      <span class="limit-date">${dayText(day)}</span>
      <span class="limit-touch">${stockLimitLabel(info)}</span>`;
    return;
  }
  const rate = `${(info.rate * 100).toFixed(0)}%`;
  const stateClass = (
    info.closeUp || info.hitUp ? 'up'
      : info.closeDown || info.hitDown ? 'down' : ''
  );
  node.hidden = false;
  node.innerHTML = `
    <span class="limit-date">${dayText(day)}</span>
    <span class="limit-chip up"><b>涨停</b>${info.upper.toFixed(2)}
      <small>+${rate}</small></span>
    <span class="limit-chip down"><b>跌停</b>${info.lower.toFixed(2)}
      <small>-${rate}</small></span>
    <span class="limit-touch ${stateClass}">${stockLimitLabel(info)}</span>`;
}

function dailyLimitInfo(daily, index) {
  const bar = daily?.bars?.[index];
  if (!bar || index <= 0) return null;
  return stockPriceLimitInfo(
    Number(daily.bars[index - 1][4]),
    daily.name,
    { high: bar[2], low: bar[3], close: bar[4] },
  );
}

function dailyLimitOverlay(limitInfos, closes) {
  const events = [];
  limitInfos.forEach((info, index) => {
    if (info?.hitUp) events.push([index, closes[index], 1]);
    if (info?.hitDown) events.push([index, closes[index], -1]);
  });
  return {
    name: '涨跌停高亮',
    type: 'custom',
    coordinateSystem: 'cartesian2d',
    xAxisIndex: 0,
    yAxisIndex: 0,
    data: events,
    encode: { x: 0, y: 1 },
    tooltip: { show: false },
    silent: true,
    clip: true,
    z: 90,
    renderItem: (params, api) => {
      const center = api.coord([api.value(0), api.value(1)]);
      const direction = Number(api.value(2));
      const width = Math.max(5, Math.abs(api.size([1, 0])[0]) * .82);
      const height = 5;
      return {
        type: 'rect',
        shape: {
          x: center[0] - width / 2,
          y: direction > 0
            ? params.coordSys.y + 2
            : params.coordSys.y + params.coordSys.height - height - 2,
          width,
          height,
        },
        style: {
          fill: direction > 0 ? '#ef6666' : '#3fc28b',
        },
      };
    },
  };
}

function marketChart() {
  if (!MARKET_CHART) {
    MARKET_CHART = echarts.init($('#stock-detail-chart'), null, {
      renderer: 'canvas',
    });
  }
  return MARKET_CHART;
}

function axisLabelDay(value) {
  const day = dayText(value);
  return day === '--' ? day : day.slice(5);
}

function axisBase() {
  return {
    axisLine: { lineStyle: { color: '#344149' } },
    axisLabel: { color: '#94a3a8' },
    splitLine: { lineStyle: { color: '#253036' } },
  };
}

function movingAverage(values, period) {
  let sum = 0;
  return values.map((value, index) => {
    sum += Number(value);
    if (index >= period) sum -= Number(values[index - period]);
    return index >= period - 1
      ? Number((sum / period).toFixed(4))
      : null;
  });
}

function stockDailyWindow(dates, selectedDate, visibleBars = 80) {
  const selectedIndex = dates.indexOf(String(selectedDate));
  const startIndex = selectedIndex >= 0
    ? Math.max(
      0,
      Math.min(
        selectedIndex - Math.floor(visibleBars / 2),
        Math.max(0, dates.length - visibleBars),
      ),
    )
    : Math.max(0, dates.length - visibleBars);
  const endIndex = Math.min(
    dates.length - 1, startIndex + visibleBars - 1);
  return {
    start: dates.length ? startIndex / dates.length * 100 : 0,
    end: dates.length ? (endIndex + 1) / dates.length * 100 : 100,
  };
}

function minuteVolumeDirections(prices, previousClose) {
  let reference = Number(previousClose);
  return prices.map(value => {
    const current = Number(value);
    const direction = current > reference
      ? 1 : current < reference ? -1 : 0;
    reference = current;
    return direction;
  });
}

function minuteVolumeColor(direction) {
  return direction > 0
    ? 'rgba(239,102,102,.72)'
    : direction < 0
      ? 'rgba(63,194,139,.72)'
      : 'rgba(148,163,168,.48)';
}

function minuteVolumeLabel(direction) {
  return direction > 0
    ? '上涨成交量' : direction < 0 ? '下跌成交量' : '平盘成交量';
}

function dailyJumpOverlay(closes) {
  return {
    name: '分时跳转热区',
    type: 'custom',
    coordinateSystem: 'cartesian2d',
    xAxisIndex: 0,
    yAxisIndex: 0,
    data: closes.map((value, index) => [index, value]),
    encode: { x: 0, y: 1 },
    tooltip: { show: false },
    z: 100,
    silent: false,
    clip: true,
    renderItem: (params, api) => {
      const center = api.coord([api.value(0), api.value(1)]);
      const band = Math.max(5, Math.abs(api.size([1, 0])[0]) * .92);
      return {
        type: 'rect',
        shape: {
          x: center[0] - band / 2,
          y: params.coordSys.y,
          width: band,
          height: params.coordSys.height,
        },
        style: { fill: 'rgba(85,197,199,.001)' },
        emphasis: {
          style: {
            fill: 'rgba(85,197,199,.16)',
            stroke: '#55c5c7',
            lineWidth: 1,
          },
        },
        cursor: 'pointer',
      };
    },
  };
}

function dailyMarketMarks(daily) {
  const bars = daily.bars || [];
  const dates = bars.map(item => compactDay(item[0]));
  const makeMark = (
    day, direction, strength, kind, price, probability = null,
    clockValue = '', displayLabel = '',
  ) => {
    const index = dates.indexOf(compactDay(day));
    if (index < 0) return null;
    const long = Number(direction) === 1;
    const actualSell = kind === 'strategy_sell';
    const simulatedSell = kind === 'simulated_sell';
    const buy = kind === 'strategy_buy';
    const formula = kind === 'formula_signal';
    const label = displayLabel || (buy
      ? '买点'
      : actualSell ? '卖出'
      : simulatedSell ? '模拟卖出'
      : signalLabel(direction, strength));
    const color = actualSell
      ? '#3fc28b'
      : simulatedSell ? '#7cae9b'
      : buy ? '#ef6666'
      : long ? '#ef6666' : '#3fc28b';
    const execution = !formula;
    const markerPrice = Number.isFinite(Number(price))
      ? Number(price)
      : long ? Number(bars[index][3]) : Number(bars[index][2]);
    const clock = String(clockValue || '').padStart(4, '0');
    const executionLabel = execution
      ? `${label}\n${clock.slice(0, 2)}:${
        clock.slice(2)} ¥${markerPrice.toFixed(2)}`
      : label;
    const probabilityText = probability !== null
      && probability !== ''
      && Number.isFinite(Number(probability))
      ? `<br>概率 ${(Number(probability) * 100).toFixed(1)}%` : '';
    return {
      name: label,
      kind,
      direction: Number(direction),
      strength,
      probability,
      coord: [index, markerPrice],
      value: label,
      symbol: execution
        ? (simulatedSell ? 'triangle' : 'diamond')
        : 'circle',
      symbolSize: execution ? 18 : strength === 'weak' ? 7 : 10,
      symbolOffset: [
        0,
        execution
          ? (long ? '-55%' : '55%')
          : 0,
      ],
      itemStyle: {
        color,
        borderColor: '#101619',
        borderWidth: execution ? 2 : 1,
      },
      label: {
        show: execution,
        color: '#fff',
        position: long ? 'top' : 'bottom',
        distance: 10,
        padding: [2, 4],
        backgroundColor: 'rgba(13,17,20,.92)',
        borderColor: color,
        borderWidth: 1,
        borderRadius: 3,
        fontSize: 9,
        fontWeight: 700,
        formatter: executionLabel,
      },
      tooltip: {
        formatter: `${label}${clockValue ? ` ${clock.slice(0, 2)}:${clock.slice(2)}` : ''}`
          + `<br>${dayText(day)} · ¥${markerPrice.toFixed(2)}`
          + probabilityText,
      },
    };
  };
  const marks = (daily.signal_marks || []).map(item =>
    makeMark(
      item[0], item[2], item[3],
      'formula_signal', item[5], item[4], item[1],
    )).filter(Boolean);
  const exitKeys = new Set();
  for (const selection of daily.selections || []) {
    const buy = makeMark(
      selection.day,
      1,
      'strong',
      'strategy_buy',
      selection.entry_price,
      null,
      selection.entry_clock,
      buyGainLabel(selectionEntryReturn(selection, daily.code)),
    );
    if (buy) marks.push(buy);
    const key = `${compactDay(selection.exit_day)}/${selection.exit_clock}`;
    if (exitKeys.has(key)) continue;
    const sell = makeMark(
      selection.exit_day,
      -1,
      'strong',
      selection.candidate_status === 'primary_trade'
        ? 'strategy_sell' : 'simulated_sell',
      selection.exit_price,
      null,
      selection.exit_clock,
      sellGainLabel(
        selectionExitDayReturn(selection, daily.code),
        selection.candidate_status !== 'primary_trade',
      ),
    );
    if (sell) marks.push(sell);
    exitKeys.add(key);
  }
  return marks;
}

function marketTradeMarkSeries(marks) {
  return {
    name: '买卖信号',
    type: 'scatter',
    xAxisIndex: 0,
    yAxisIndex: 0,
    z: 40,
    silent: false,
    tooltip: {
      trigger: 'item',
      formatter: params => params.data.tooltipText || params.name,
    },
    data: marks.map(mark => ({
      name: mark.name,
      kind: mark.kind,
      value: mark.coord,
      symbol: mark.symbol,
      symbolSize: mark.symbolSize,
      symbolOffset: mark.symbolOffset,
      itemStyle: mark.itemStyle,
      label: mark.label,
      tooltipText: mark.tooltip?.formatter,
    })),
  };
}

function renderDailyMarket() {
  const { daily, row } = MARKET_STATE;
  const bars = daily.bars || [];
  const dates = bars.map(item => item[0]);
  const closes = bars.map(item => Number(item[4]));
  const ma5 = movingAverage(closes, 5);
  const ma10 = movingAverage(closes, 10);
  const ma20 = movingAverage(closes, 20);
  const { start, end } = stockDailyWindow(dates, row.day);
  const marks = dailyMarketMarks(daily);
  const limitInfos = bars.map((_item, index) =>
    dailyLimitInfo(daily, index));
  const chart = marketChart();
  chart.off('click');
  chart.setOption({
    animation: false,
    legend: {
      top: 2, right: 12,
      data: ['MA5', 'MA10', 'MA20'],
      textStyle: { color: '#94a3a8' },
    },
    tooltip: {
      trigger: 'axis',
      confine: true,
      formatter: items => {
        const index = items[0]?.dataIndex;
        const item = bars[index];
        if (!item) return '暂无数据';
        const limit = limitInfos[index];
        const averages = [
          ['MA5', ma5[index]],
          ['MA10', ma10[index]],
          ['MA20', ma20[index]],
        ].filter(value => value[1] != null)
          .map(value => `${value[0]} ${Number(value[1]).toFixed(2)}`)
          .join('　');
        return `${dayText(item[0])}<br>开 ${Number(item[1]).toFixed(2)}　收 ${Number(item[4]).toFixed(2)}`
          + `<br>高 ${Number(item[2]).toFixed(2)}　低 ${Number(item[3]).toFixed(2)}`
          + (averages ? `<br>${averages}` : '')
          + `<br>成交额 ¥${money(item[5])}`
          + (
            limit && !limit.unlimited
              ? `<br><span style="color:#ef6666">涨停 ${limit.upper.toFixed(2)}</span>　`
                + `<span style="color:#3fc28b">跌停 ${limit.lower.toFixed(2)}</span>`
                + `<br>${stockLimitLabel(limit)}`
              : ''
          );
      },
    },
    axisPointer: {
      link: [{ xAxisIndex: 'all' }],
      lineStyle: { color: '#55c5c7' },
    },
    grid: [
      { left: 58, right: 18, top: 42, height: '58%' },
      { left: 58, right: 18, top: '75%', height: '11%' },
    ],
    xAxis: [
      {
        ...axisBase(),
        type: 'category', data: dates,
        boundaryGap: true,
        axisLabel: { show: false },
      },
      {
        ...axisBase(),
        type: 'category',
        gridIndex: 1,
        data: dates,
        boundaryGap: true,
        axisLabel: {
          color: '#94a3a8',
          hideOverlap: true,
          formatter: axisLabelDay,
        },
      },
    ],
    yAxis: [
      {
        ...axisBase(),
        type: 'value', scale: true,
        axisLabel: { formatter: value => Number(value).toFixed(2) },
      },
      {
        ...axisBase(),
        type: 'value', scale: true,
        gridIndex: 1,
        axisLabel: {
          formatter: value => `${(value / 1e8).toFixed(1)}亿`,
        },
      },
    ],
    dataZoom: [
      { type: 'inside', xAxisIndex: [0, 1], start, end },
      {
        type: 'slider',
        xAxisIndex: [0, 1],
        height: 18, bottom: 2, start, end,
        borderColor: '#344149',
        backgroundColor: '#101619',
        fillerColor: 'rgba(85,197,199,.12)',
        textStyle: { color: '#94a3a8' },
      },
    ],
    series: [
      {
        name: '日K',
        type: 'candlestick',
        data: bars.map(item => [item[1], item[4], item[3], item[2]]),
        itemStyle: {
          color: '#ef5b67',
          color0: '#39b980',
          borderColor: '#ef5b67',
          borderColor0: '#39b980',
        },
        markLine: {
          symbol: 'none',
          lineStyle: { color: '#e5b94f', type: 'dashed' },
          label: { color: '#e5b94f', formatter: '入选日' },
          data: [{ xAxis: String(row.day) }],
        },
      },
      marketTradeMarkSeries(marks),
      {
        name: 'MA5', type: 'line', data: ma5,
        showSymbol: false,
        lineStyle: { width: 1.4, color: '#e5b94f' },
      },
      {
        name: 'MA10', type: 'line', data: ma10,
        showSymbol: false,
        lineStyle: { width: 1.4, color: '#55c5c7' },
      },
      {
        name: 'MA20', type: 'line', data: ma20,
        showSymbol: false,
        lineStyle: { width: 1.4, color: '#c084fc' },
      },
      {
        name: '成交额',
        type: 'bar',
        xAxisIndex: 1,
        yAxisIndex: 1,
        data: bars.map(item => ({
          value: Number(item[5]),
          itemStyle: {
            color: Number(item[4]) >= Number(item[1])
              ? 'rgba(239,102,102,.55)'
              : 'rgba(63,194,139,.55)',
          },
        })),
      },
      dailyLimitOverlay(limitInfos, closes),
      dailyJumpOverlay(closes),
    ],
  }, true);
  chart.on('click', params => {
    const index = Number(params?.dataIndex);
    const day = dates[index];
    if (day) openMarketDate(day);
  });
  const formulaMarks = marks.filter(mark =>
    mark.kind === 'formula_signal');
  const sellMarks = marks.filter(mark =>
    ['strategy_sell', 'simulated_sell'].includes(mark.kind));
  $('#stock-market-status').textContent =
    `前复权日K ${dayText(bars[0][0])} 至 ${dayText(bars.at(-1)[0])}`
    + ` · 多空 ${formulaMarks.length} · 卖点 ${sellMarks.length}`
    + ' · 点击任意K线查看对应分时';
  const selectedIndex = dates.indexOf(String(row.day));
  renderStockLimitBand(
    limitInfos[selectedIndex >= 0 ? selectedIndex : dates.length - 1],
    dates[selectedIndex >= 0 ? selectedIndex : dates.length - 1],
  );
}

function normalizedMinutePoints(minute) {
  const points = [...(minute.points || [])];
  if (!points.length) return points;
  const firstClock = String(points[0][0]).padStart(4, '0');
  if (firstClock > '0930') {
    const opening = Number(points[0][1]);
    points.unshift([
      '0930',
      opening,
      opening,
      opening,
      opening,
      0,
      0,
    ]);
  }
  return points;
}

function availableMinuteDates(state = MARKET_STATE) {
  if (!state?.daily) return [];
  const local = new Set();
  const barDays = (state.daily.bars || [])
    .map(item => compactDay(item[0]));
  for (const selection of state.daily.selections || []) {
    const start = compactDay(selection.day);
    const end = compactDay(selection.exit_day);
    local.add(start);
    if (end) {
      for (const day of barDays) {
        if (day >= start && day <= end) local.add(day);
      }
    }
  }
  return [
    ...new Set(
      barDays
        .filter(day => day.startsWith('2026') || local.has(day)),
    ),
  ].sort();
}

function renderMinuteNavigation(state = MARKET_STATE) {
  const dates = availableMinuteDates(state);
  const current = compactDay(state?.minute?.day || state?.row?.day);
  $('#stock-minute-date').innerHTML = dates.map(day =>
    `<option value="${day}">${dayText(day)}</option>`).join('');
  $('#stock-minute-date').value = current;
  const index = dates.indexOf(current);
  $('#stock-minute-prev').disabled = index <= 0;
  $('#stock-minute-next').disabled =
    index < 0 || index >= dates.length - 1;
}

async function moveMinuteDate(offset) {
  const dates = availableMinuteDates();
  const current = compactDay(
    MARKET_STATE?.minute?.day || MARKET_STATE?.row?.day);
  const index = dates.indexOf(current);
  const target = dates[index + offset];
  if (target) await openMarketDate(target);
}

function minuteMarketMarks(minute) {
  const { row, daily } = MARKET_STATE;
  const day = compactDay(minute.day);
  const points = normalizedMinutePoints(minute);
  const clocks = points.map(item => String(item[0]).padStart(4, '0'));
  const previousClose = Number(minute.previous_close);
  const makeMark = (
    name, clockValue, direction, strength, price, kind,
  ) => {
    const clock = String(clockValue).padStart(4, '0');
    let index = clocks.indexOf(clock);
    if (index < 0) {
      index = clocks.findIndex(value => value > clock);
    }
    if (index < 0) return null;
    const long = Number(direction) === 1;
    const actualSell = kind === 'strategy_sell';
    const simulatedSell = kind === 'simulated_sell';
    const execution = [
      'strategy_buy', 'strategy_sell', 'simulated_sell',
    ].includes(kind);
    const labelled = execution || kind === 'confirmation';
    const markerPrice = Number.isFinite(Number(price))
      ? Number(price) : Number(points[index][4]);
    const label = name || (
      kind === 'strategy_buy' ? '买点'
      : actualSell ? '卖出'
      : simulatedSell ? '模拟卖出'
      : signalLabel(direction, strength)
    );
    const color = actualSell
      ? '#3fc28b'
      : simulatedSell ? '#7cae9b'
      : kind === 'confirmation' ? '#e5b94f'
      : long ? '#ef6666' : '#3fc28b';
    const change = (markerPrice / previousClose - 1) * 100;
    const executionLabel = execution
      ? `${label}\n${clock.slice(0, 2)}:${
        clock.slice(2)} ¥${markerPrice.toFixed(2)}`
      : `${label} ${clock.slice(0, 2)}:${clock.slice(2)}`;
    return {
      name: label,
      kind,
      coord: [index, markerPrice],
      value: label,
      symbol: execution
        ? (simulatedSell ? 'triangle' : 'diamond')
        : 'circle',
      symbolSize: execution
        ? 14 : kind === 'confirmation' ? 10
          : strength === 'weak' ? 6 : 8,
      symbolOffset: [
        0,
        execution
          ? (long ? '-35%' : '35%')
          : kind === 'confirmation' ? '35%' : 0,
      ],
      itemStyle: {
        color,
        borderColor: '#101619',
        borderWidth: 1,
      },
      label: {
        show: labelled,
        position: kind === 'confirmation'
          ? 'bottom' : long ? 'top' : 'bottom',
        distance: 10,
        color,
        backgroundColor: 'rgba(13,17,20,.92)',
        borderColor: color,
        borderWidth: 1,
        borderRadius: 3,
        padding: [2, 4],
        fontSize: 9,
        fontWeight: 700,
        formatter: [
          'strategy_buy',
          'strategy_sell',
          'simulated_sell',
        ].includes(kind)
          ? executionLabel
          : `${label} ${clock.slice(0, 2)}:${clock.slice(2)}`,
      },
      tooltip: {
        formatter: `${label} ${clock.slice(0, 2)}:${clock.slice(2)}`
          + `<br>¥${markerPrice.toFixed(2)}`
          + `<br>${change >= 0 ? '+' : ''}${change.toFixed(2)}%`,
      },
    };
  };
  const marks = (minute.signal_marks || []).map(item =>
    makeMark(
      '', item[1], item[2], item[3],
      item[5], 'formula_signal',
    )).filter(Boolean);
  for (const selection of daily.selections || []) {
    if (compactDay(selection.day) === day) {
      const confirmation = makeMark(
        '确认', '0936', 1, 'strong',
        null, 'confirmation',
      );
      const buy = makeMark(
        buyGainLabel(selectionEntryReturn(selection, row.code)),
        selection.entry_clock, 1, 'strong',
        selection.entry_price, 'strategy_buy',
      );
      if (confirmation) marks.push(confirmation);
      if (buy) marks.push(buy);
    }
    if (compactDay(selection.exit_day) === day) {
      const actual = selection.candidate_status === 'primary_trade';
      const sell = makeMark(
        sellGainLabel(
          selectionExitDayReturn(selection, row.code),
          !actual,
        ),
        selection.exit_clock,
        -1,
        'strong',
        selection.exit_price,
        actual ? 'strategy_sell' : 'simulated_sell',
      );
      if (sell) marks.push(sell);
    }
  }
  if (
    !marks.some(mark => mark.kind === 'strategy_buy')
    && compactDay(row.day) === day
  ) {
    const buy = makeMark(
      buyGainLabel(row.entry_return),
      row.entry_clock, 1, 'strong',
      row.entry_price, 'strategy_buy',
    );
    if (buy) marks.push(buy);
  }
  return marks;
}

async function loadMinuteForDay(day, state = MARKET_STATE) {
  const compact = compactDay(day);
  const code = state.row.code;
  try {
    return await loadMarketAsset(
      `candidate-market/minutes/${compact}/${code.slice(0, 2)}/${code}.json`,
    );
  } catch (localError) {
    try {
      const pack = await loadCandidatePack('minutes', compact.slice(0, 6));
      const record = pack.records?.[`${compact}/${code}`];
      if (record) return record;
    } catch {
      // Continue to the independent monthly archive fallback.
    }
    if (!compact.startsWith('2026')) throw localError;
    const month = compact.slice(0, 6);
    const routed = DATA.minute_archive?.month_base_urls?.[month];
    const base = String(
      routed || DATA.minute_archive?.base_url || ''
    ).replace(/\/+$/, '');
    if (!base) throw localError;
    const payload = await loadCompressedAsset(
      `${base}/months/${month}/${code.slice(0, 2)}/${code}.json.gz`,
    );
    const values = payload.days || [payload];
    const source = values.find(item =>
      compactDay(item.date) === compact);
    if (!source) throw localError;
    const bars = state.daily?.bars || [];
    const index = bars.findIndex(item => compactDay(item[0]) === compact);
    const previousClose = index > 0
      ? Number(bars[index - 1][4])
      : Number(source.previous_close);
    return {
      schema: 'awakening-strong-momentum-minute-v1',
      code,
      name: state.row.name,
      day: compact,
      previous_close: previousClose,
      points: source.points || [],
      signal_marks: (state.daily?.signal_marks || []).filter(
        mark => compactDay(mark[0]) === compact),
    };
  }
}

async function openMarketDate(day) {
  const state = MARKET_STATE;
  if (!state) return;
  $('#stock-market-status').textContent =
    `正在读取 ${dayText(day)} 的真实1分钟`;
  try {
    const minute = await loadMinuteForDay(day, state);
    if (MARKET_STATE !== state) return;
    state.minute = minute;
    setMarketView('minute');
  } catch (_error) {
    if (MARKET_STATE === state) {
      $('#stock-market-status').textContent =
        `${dayText(day)} 暂无统一1分钟归档，日K保持可用`;
    }
  }
}

function renderMinuteMarket() {
  const { minute, row } = MARKET_STATE;
  const points = normalizedMinutePoints(minute);
  const clocks = points.map(item => item[0]);
  const prices = points.map(item => Number(item[4]));
  const volumes = points.map(item => Number(item[5]));
  const amounts = points.map(item => Number(item[6]));
  const previousClose = Number(minute.previous_close);
  const directions = minuteVolumeDirections(prices, previousClose);
  let cumulativeVolume = 0;
  let cumulativeAmount = 0;
  const averages = points.map((_item, index) => {
    cumulativeVolume += Math.max(0, volumes[index]);
    cumulativeAmount += Math.max(0, amounts[index]);
    return cumulativeVolume > 0
      ? cumulativeAmount / cumulativeVolume : null;
  });
  const span = Math.max(
    previousClose * .003,
    ...prices.map(price => Math.abs(price - previousClose)),
  ) * 1.12;
  const markPoints = minuteMarketMarks(minute);
  const finitePrices = prices.filter(Number.isFinite);
  const limitInfo = stockPriceLimitInfo(
    previousClose,
    row.name,
    {
      high: finitePrices.length ? Math.max(...finitePrices) : null,
      low: finitePrices.length ? Math.min(...finitePrices) : null,
      close: finitePrices.at(-1),
    },
  );
  renderStockLimitBand(limitInfo, minute.day);
  const limitTolerance = .0051;
  const limitUpPrices = prices.map(price => (
    limitInfo && !limitInfo.unlimited
    && price >= limitInfo.upper - limitTolerance
      ? price : null
  ));
  const limitDownPrices = prices.map(price => (
    limitInfo && !limitInfo.unlimited
    && price <= limitInfo.lower + limitTolerance
      ? price : null
  ));
  const legend = ['价格', '当日均价'];
  if (limitInfo?.hitUp) legend.push('涨停区段');
  if (limitInfo?.hitDown) legend.push('跌停区段');
  legend.push('方向成交量');
  const chart = marketChart();
  chart.off('click');
  chart.setOption({
    animation: false,
    legend: {
      top: 2, right: 12,
      data: legend,
      textStyle: { color: '#94a3a8' },
    },
    tooltip: {
      trigger: 'axis', confine: true,
      formatter: items => {
        const index = items[0]?.dataIndex;
        if (index == null) return '';
        const change = (prices[index] / previousClose - 1) * 100;
        return `${dayText(minute.day)} ${clocks[index].slice(0, 2)}:${clocks[index].slice(2)}`
          + `<br>价格 ${prices[index].toFixed(2)}`
          + `<br>涨跌幅 ${change >= 0 ? '+' : ''}${change.toFixed(2)}%`
          + `<br>当日均价 ${averages[index]?.toFixed(2) || '--'}`
          + `<br>${minuteVolumeLabel(directions[index])} ${volumes[index].toLocaleString('zh-CN')} 股`;
      },
    },
    axisPointer: { link: [{ xAxisIndex: 'all' }] },
    grid: [
      { left: 58, right: 18, top: 82, height: '44%' },
      { left: 58, right: 18, top: '69%', height: '20%' },
    ],
    xAxis: [
      {
        ...axisBase(),
        type: 'category',
        data: clocks,
        boundaryGap: false,
        axisLabel: {
          color: '#94a3a8',
          interval: (_index, value) => (
            ['0930', '1030', '1130', '1301', '1400', '1500']
              .includes(value)
          ),
          formatter: value => `${value.slice(0, 2)}:${value.slice(2)}`,
        },
      },
      {
        ...axisBase(),
        type: 'category',
        gridIndex: 1,
        data: clocks,
        boundaryGap: true,
        axisLabel: { show: false },
      },
    ],
    yAxis: [
      {
        ...axisBase(),
        type: 'value',
        min: Math.max(.01, previousClose - span),
        max: previousClose + span,
        axisLabel: {
          formatter: value => {
            const change = (Number(value) / previousClose - 1) * 100;
            return `${change > 0 ? '+' : ''}${change.toFixed(2)}%`;
          },
        },
      },
      {
        ...axisBase(),
        type: 'value',
        gridIndex: 1,
        axisLabel: { show: false },
      },
    ],
    series: [
      {
        name: '价格',
        type: 'line',
        data: prices,
        showSymbol: false,
        lineStyle: { width: 2, color: '#78a8e8' },
        itemStyle: { color: '#78a8e8' },
        areaStyle: { color: 'rgba(120,168,232,.08)' },
        markLine: {
          silent: true,
          symbol: 'none',
          lineStyle: { type: 'dashed', color: '#e5b94f' },
          label: {
            show: true,
            position: 'start',
            color: '#e5b94f',
            formatter: '0.00%',
          },
          data: [
            { yAxis: previousClose },
            ...(
              limitInfo && !limitInfo.unlimited
                ? [{
                  yAxis: limitInfo.upper,
                  lineStyle: {
                    type: 'dashed',
                    color: '#ef6666',
                    width: 1.2,
                  },
                  label: {
                    show: true,
                    position: 'insideEndTop',
                    color: '#ef6666',
                    formatter: `涨停 +${(limitInfo.rate * 100).toFixed(0)}%`,
                  },
                }, {
                  yAxis: limitInfo.lower,
                  lineStyle: {
                    type: 'dashed',
                    color: '#3fc28b',
                    width: 1.2,
                  },
                  label: {
                    show: true,
                    position: 'insideEndBottom',
                    color: '#3fc28b',
                    formatter: `跌停 -${(limitInfo.rate * 100).toFixed(0)}%`,
                  },
                }]
                : []
            ),
          ],
        },
      },
      marketTradeMarkSeries(markPoints),
      ...(
        limitInfo?.hitUp
          ? [{
            name: '涨停区段',
            type: 'line',
            data: limitUpPrices,
            showSymbol: true,
            symbol: 'circle',
            symbolSize: 5,
            connectNulls: false,
            lineStyle: { width: 5, color: '#ef6666' },
            itemStyle: { color: '#ef6666' },
            emphasis: { disabled: true },
            z: 12,
          }]
          : []
      ),
      ...(
        limitInfo?.hitDown
          ? [{
            name: '跌停区段',
            type: 'line',
            data: limitDownPrices,
            showSymbol: true,
            symbol: 'circle',
            symbolSize: 5,
            connectNulls: false,
            lineStyle: { width: 5, color: '#3fc28b' },
            itemStyle: { color: '#3fc28b' },
            emphasis: { disabled: true },
            z: 12,
          }]
          : []
      ),
      {
        name: '当日均价',
        type: 'line',
        data: averages,
        showSymbol: false,
        lineStyle: { width: 1.3, color: '#e5b94f' },
        itemStyle: { color: '#e5b94f' },
      },
      {
        name: '方向成交量',
        type: 'bar',
        xAxisIndex: 1,
        yAxisIndex: 1,
        barCategoryGap: '5%',
        barMinHeight: 1,
        data: volumes.map((value, index) => ({
          value,
          itemStyle: { color: minuteVolumeColor(directions[index]) },
        })),
      },
    ],
  }, true);
  $('#stock-market-status').textContent =
    `${dayText(minute.day)} 前复权1分钟 · 昨收 ${previousClose.toFixed(2)}`
    + ` · ${points.length} 点（含09:30开盘）`
    + (limitInfo && (limitInfo.hitUp || limitInfo.hitDown)
      ? ` · ${stockLimitLabel(limitInfo)}` : '')
    + ' · '
    + markPoints.map(mark => mark.name).join(' · ');
  renderMinuteNavigation();
}

function setMarketView(view) {
  if (!MARKET_STATE) return;
  MARKET_STATE.view = view;
  const daily = view === 'daily';
  $('#stock-daily-tab').classList.toggle('active', daily);
  $('#stock-minute-tab').classList.toggle('active', !daily);
  $('#stock-daily-tab').setAttribute('aria-selected', String(daily));
  $('#stock-minute-tab').setAttribute('aria-selected', String(!daily));
  $('#stock-minute-nav').hidden = daily;
  if (daily) {
    if (MARKET_STATE.daily) renderDailyMarket();
  } else if (MARKET_STATE.minute) {
    renderMinuteMarket();
  }
  requestAnimationFrame(() => marketChart().resize());
}

async function openCandidateMarket(row, initialView = 'daily') {
  const day = String(row.day);
  MARKET_STATE = {
    row,
    daily: null,
    minute: null,
    view: initialView,
  };
  $('#stock-dialog-title').textContent = `${row.code} ${row.name}`;
  $('#stock-dialog-meta').textContent = [
    reviewModeLabel(row),
    row.candidate_rank ? `Top${row.candidate_rank}` : '',
    row.candidate_status_reason || '',
    row.sector_name || '',
  ].filter(Boolean).join(' · ');
  $('#stock-entry-tags').innerHTML = entryTagsHtml(row);
  $('#detail-signal-day').textContent = dayText(day);
  $('#detail-entry').textContent =
    finiteNumber(row.entry_price)
      ? `${String(row.entry_clock).padStart(4, '0')} · ¥${
        Number(row.entry_price).toFixed(2)}`
      : '待确认';
  $('#detail-exit').textContent =
    row.exit_day && finiteNumber(row.exit_price)
      ? `${dayText(row.exit_day)} · ${
        String(row.exit_clock).padStart(4, '0')} · ¥${
        Number(row.exit_price).toFixed(2)}`
      : '--';
  $('#detail-exit-reason').textContent =
    exitReasonText(row.exit_reason, true);
  $('#detail-return').textContent = pct(row.net_return);
  $('#detail-return').className = tone(row.net_return);
  $('#detail-support').textContent =
    row.dynamic_support_touched
      ? `10:00前触达 · ${
        String(row.dynamic_support_entry_clock).padStart(4, '0')
      } · ¥${Number(row.dynamic_support_price).toFixed(2)}`
      : [
      row.late_dynamic_support_touched
        ? `订单到期后 ${String(row.full_day_dynamic_support_touch_clock).padStart(4, '0')} 触达`
        : '全天未触达动态支撑',
      finiteNumber(row.maximum_pullback_discount)
        ? `10:00前最大回落 ${pct(row.maximum_pullback_discount)}`
        : '',
      row.maximum_pullback_clock
        ? String(row.maximum_pullback_clock).padStart(4, '0')
        : '',
      ].filter(Boolean).join(' · ');
  $('#detail-prior-day').textContent =
    [
      row.previous_day_closed_limit_up
        ? '涨停' : signedPct(row.previous_day_return),
      Number.isFinite(Number(row.previous_day_amount_ratio))
        ? `量比 ${Number(row.previous_day_amount_ratio).toFixed(2)}`
        : '',
    ].filter(Boolean).join(' · ');
  $('#stock-market-status').textContent = '正在读取日K与分时';
  $('#stock-minute-nav').hidden = true;
  $('#stock-minute-date').innerHTML = '';
  $('#stock-dialog').showModal();
  marketChart().clear();
  setMarketView(initialView);
  const state = MARKET_STATE;
  try {
    const daily = await loadMarketAsset(
        `candidate-market/daily/${row.code.slice(0, 2)}/${row.code}.json`,
      ).catch(async () => {
        const pack = await loadCandidatePack(
          'daily', row.code.slice(0, 2),
        );
        const record = pack.records?.[row.code];
        if (!record) throw new Error(`日K数据缺少 ${row.code}`);
        return record;
      });
    if (MARKET_STATE !== state) return;
    state.daily = daily;
    setMarketView('daily');
    try {
      const minute = await loadMinuteForDay(day, state);
      if (MARKET_STATE !== state) return;
      state.minute = minute;
      setMarketView(initialView);
    } catch (error) {
      if (MARKET_STATE === state) {
        setMarketView('daily');
        $('#stock-market-status').textContent =
          `${dayText(day)} 分时暂不可用，日K可正常查看：${error.message}`;
      }
    }
  } catch (error) {
    if (MARKET_STATE === state) {
      $('#stock-market-status').textContent = `行情读取失败：${error.message}`;
    }
  }
}

function candidateRows() {
  const year = $('#candidate-year').value;
  const status = $('#candidate-status').value;
  const result = $('#candidate-result').value;
  const search = $('#candidate-search').value.trim().toLowerCase();
  return DATA.candidate_rows.filter((row) => {
    if (year !== 'all' && String(row.year) !== year) return false;
    if (status !== 'all' && row.candidate_status !== status) return false;
    if (result === 'profit' && Number(row.net_return) <= 0) return false;
    if (result === 'loss' && Number(row.net_return) >= 0) return false;
    return !search || `${row.code} ${row.name}`.toLowerCase().includes(search);
  });
}

function renderCandidates() {
  const counts = DATA.candidate_scope.counts;
  $('#candidate-kpis').innerHTML = [
    kpi('V555候选总数', String(counts.total), '完整每日 Top2 轴'),
    kpi(
      '当时正式推荐',
      String(counts.production_recommendation || 0),
      '来自V555企微通知审计',
    ),
    kpi('主账户交易', String(counts.primary_trade), '实际进入冻结账户'),
    kpi('观察候选', String(counts.observation_candidate), '持仓或暂停期间'),
    kpi('成交受限', String(counts.entry_unfillable || 0), '09:37未满足成交约束'),
    kpi(
      '盘后恢复',
      String(counts.postclose_recovered_candidate || 0),
      '权威分钟复算，仅作历史证据',
    ),
  ].join('');
  const rows = candidateRows();
  $('#candidate-count').textContent = `${rows.length} / ${counts.total}`;
  const statusLabels = {
    primary_trade: '主账户交易',
    production_recommendation: '当时正式推荐',
    observation_candidate: '观察候选',
    entry_unfillable: '成交受限',
    postclose_recovered_candidate: '盘后恢复候选',
  };
  $('#candidate-table').innerHTML = `
    <thead><tr><th>日期</th><th>股票</th><th>排名</th><th>状态</th>
    <th>研究标签</th><th>市场 / 板块</th><th>09:36确认</th>
    <th>09:37入场</th><th>退出 / 原因</th><th>持有</th><th>净收益</th></tr></thead>
    <tbody>${rows.map((row) => `
      <tr><td>${dayText(row.day)}</td><td>
      <button class="candidate-stock" type="button"
        data-code="${row.code}" data-day="${row.day}">
        <strong>${escapeHtml(row.name)}</strong><small>${row.code}</small>
      </button></td>
      <td>${row.candidate_rank}/${row.basket_size}</td>
      <td><span class="badge ${row.candidate_status}">${statusLabels[row.candidate_status] || row.candidate_status}</span></td>
      <td>${entryTagsHtml(row)}</td>
      <td class="market-sector-cell">
        <strong>${escapeHtml(row.sector_name || '未映射板块')}</strong>
        <small>热度 ${pct(row.sector_heat_rank_0936)}
          · 板块 ${signedPct(row.sector_return_0936)}</small>
        <small>${escapeHtml(row.market_state_label || '')}
          · 市场 ${signedPct(row.market_mean)}</small>
      </td>
      <td class="${tone(row.confirmation_return)}">${pct(row.confirmation_return)}</td>
      <td class="candidate-entry ${tone(row.entry_return)}">
        <strong>${pct(row.entry_return)}</strong>
        <small>¥${Number(row.entry_price).toFixed(2)}</small>
      </td>
      <td class="candidate-exit">
        <strong>${row.exit_day
          ? `${dayText(row.exit_day)} ${String(row.exit_clock).padStart(4, '0')}`
          : '待前向结果'}</strong>
        <small title="${escapeHtml(exitReasonText(row.exit_reason, true))}">
          ${escapeHtml(exitReasonText(row.exit_reason))}
        </small>
      </td>
      <td>${finiteNumber(row.hold_days) ? `${row.hold_days}日` : '--'}</td>
      <td class="${tone(row.net_return)}">${pct(row.net_return)}</td></tr>`).join('')}</tbody>`;
  $('#candidate-table').querySelectorAll('.candidate-stock').forEach(
    button => button.addEventListener('click', () => {
      const row = DATA.candidate_rows.find(item =>
        item.code === button.dataset.code
        && String(item.day) === button.dataset.day);
      if (row) openCandidateMarket(row);
    }),
  );
  const sync = DATA.selection_sync || {};
  $('#sync-state').textContent = sync.status === 'ready'
    ? `同步正常 · ${dateTime(sync.updated_at)}`
    : `同步状态：${sync.status || '不可用'}`;
  $('#sync-state').className = `status ${sync.status === 'ready' ? 'ready' : ''}`;
}

function falconDailyConclusion(row) {
  const conclusions = {
    current_final_protocol_replay_data_unavailable:
      ['复核数据不可用', '当日已执行最终版复核，但缺少可形成严格结论的数据'],
    no_accepted_236_sector_activation_or_executable_entry:
      ['无合格推荐', '没有通过236%入口激活及可执行买点门控的股票'],
    production_runtime_no_opportunity:
      ['主动空仓', '生产运行已完成，当日没有满足最终门控的机会'],
    production_runtime_opportunity:
      ['当日有正式推荐', '已汇总全天正式机会；推荐不等于实际成交'],
    production_runtime_risk_off_waiting:
      ['风险关闭', '生产运行已完成，市场风险门禁要求保持现金'],
    production_runtime_data_unavailable:
      ['数据降级空仓', '生产运行已完成，关键输入不可用且禁止产生候选'],
    production_runtime_degraded_no_trade:
      ['安全降级空仓', '外部依赖重试耗尽，系统已签名闭环并禁止交易'],
  };
  return conclusions[row.replay_conclusion]
    || ['无合格推荐', row.replay_conclusion || '当日未产生最终协议推荐'];
}

function renderCoreResearch() {
  renderHotHistory();
}

function backtestAuditRows() {
  const audit = DATA.falcon_backtest_audit;
  if (!audit) return [];
  const year = $('#hot-history-year').value;
  const search = $('#hot-history-search').value.trim().toLowerCase();
  const result = $('#backtest-audit-result').value;
  const mode = $('#backtest-audit-mode').value;
  return (audit.selection_rows || audit.rows).filter((row) => {
    if (year !== 'all' && String(row.day).slice(0, 4) !== year) return false;
    if (
      result === 'excluded_account'
      && row.included_in_account_return !== false
    ) return false;
    if (
      result !== 'all'
      && result !== 'excluded_account'
      && row.candidate_outcome !== result
    ) return false;
    if (mode !== 'all' && row.selection_method !== mode) return false;
    const haystack = [
      row.code, row.name, row.sector_code, row.sector_name,
      row.recommendation_reason,
    ].join(' ').toLowerCase();
    return !search || haystack.includes(search);
  });
}

function renderBacktestAudit() {
  const audit = DATA.falcon_backtest_audit;
  if (!audit) {
    $('#backtest-audit-kpis').innerHTML = '';
    $('#backtest-audit-count').textContent = '无数据';
    $('#backtest-audit-notice').textContent = '历史逐笔证据不可用。';
    $('#backtest-audit-table').innerHTML = '';
    return;
  }
  $('#backtest-audit-kpis').innerHTML = [
    kpi('300日账户收益', signedPct(audit.account_return),
      `${audit.trade_days}笔成交，${audit.selection_signals}个选股信号`,
      tone(audit.account_return)),
    kpi('压力账户收益', signedPct(audit.stress_return),
      '买卖延迟一分钟，双倍费用',
      tone(audit.stress_return)),
    kpi('核心 / 热榜补充',
      `${audit.formal_trades} / ${audit.supplement_trades}`,
      `历史回测最后入选日 ${dayText(audit.through_day)}`),
    kpi('胜率 / 最大回撤',
      `${pct(audit.win_rate)} / ${pct(audit.maximum_drawdown)}`,
      '10万元共享现金账户'),
  ].join('');
  const candidateSummary = audit.candidate_return_summary || {};
  $('#backtest-audit-notice').textContent = [
    `以下${audit.selection_signals}个选股信号全部计算候选独立收益：统一按入选价买入、下一交易日10:00卖出，买卖各计0.1%费用。其中${audit.trade_days}笔纳入共享现金账户总收益，${audit.skipped_selections}笔只展示候选收益，不重复占用资金。`,
    `候选独立胜率${pct(candidateSummary.win_rate)}，平均每笔${signedPct(candidateSummary.average_return)}。板块确认与热榜确认分别展示，账户收益仍按各自策略的实际退出规则核算。`,
    `普通收益${signedPct(audit.account_return)}，压力收益${signedPct(audit.stress_return)}，最大回撤${pct(audit.maximum_drawdown)}。`,
    '这是历史事后回测，不是真实成交或严格样本外结果，前向结果将单独披露。',
    ...(audit.limitations || []),
  ].join(' ');
  const rows = backtestAuditRows();
  $('#backtest-audit-count').textContent =
    `${rows.length} / ${audit.selection_signals}`;
  $('#backtest-audit-table').innerHTML = `
    <thead><tr>
      <th>日期</th><th>股票 / 板块</th><th>入选方式 / 买入价</th>
      <th>入选依据</th><th>核心指标</th><th>独立观察卖出</th>
      <th>候选独立收益</th><th>账户统计</th>
    </tr></thead>
    <tbody>${rows.map((row) => `<tr>
      <td>${dayText(row.day)}</td>
      <td><strong>${escapeHtml(row.name)}</strong>
        <small>${escapeHtml(row.code)} · ${
          escapeHtml(row.source_channel_name || row.sector_name || '--')}</small></td>
      <td><strong>${escapeHtml(row.selection_method_name)}</strong>
        <small>${dateTime(row.buy_at)} · ¥${Number(row.buy_price).toFixed(2)}${
            finiteNumber(row.entry_return)
              ? ` · 前收${signedPct(row.entry_return)}` : ''}</small></td>
      <td class="review-reason">
        <strong>${dateTime(row.signal_at)}</strong>
        <small>${escapeHtml(row.recommendation_reason)}</small></td>
      <td>${finiteNumber(row.core_score)
        ? `<strong>核心分 ${Number(row.core_score).toFixed(3)}</strong>
          <small>领先差 ${Number(row.lead_margin) >= 0 ? '+' : ''}${
            Number(row.lead_margin).toFixed(3)}${
            row.wait_minutes ? ` · 等待${row.wait_minutes}分钟` : ''}</small>`
        : `<strong>热榜 #${row.hot_rank ?? '--'}</strong>
          <small>竞价 ${finiteNumber(row.auction_amount_ratio_20d)
            ? `${Number(row.auction_amount_ratio_20d).toFixed(2)}x` : '--'}
          · 仓位${pct(row.target_position)}</small>`}</td>
      <td><strong>${dateTime(row.candidate_exit_at)}</strong>
        <small>¥${Number(row.candidate_exit_price).toFixed(2)} · ${
          row.candidate_exit_basis
            === 'next_session_final_auction_open_fallback'
            ? '次日竞价降级' : '次日10:00'}</small></td>
      <td class="${tone(row.candidate_return)}"><strong>${
        signedPct(row.candidate_return)}</strong>
        <small>双边各0.1%</small></td>
      <td><span class="audit-badge ${
        row.included_in_account_return ? 'warning' : ''
      }">${row.included_in_account_return
        ? '纳入账户总收益' : '仅候选收益'}</span>
        <small class="audit-note">${row.included_in_account_return
          ? `策略退出 ${signedPct(row.net_return)}`
          : '现金或执行条件未占用账户'}</small></td>
    </tr>`).join('')}</tbody>`;
}

const reviewModeLabel = row => row.mode_label || '擒龙 V555';

function refreshReviewDates(preferLive = false) {
  const strategyReview = DATA.production_strategy_review || {};
  const values = new Set(
    (strategyReview.review_dates || DATA.review_dates || []).map(compactDay),
  );
  const liveEligible = Boolean(
    LIVE_DATA?.date
    && LIVE_DATA.status !== 'stale_release_waiting_next_signal'
  );
  if (liveEligible) values.add(compactDay(LIVE_DATA.date));
  REVIEW_DATES = [...values].filter(Boolean).sort();
  const select = $('#review-date');
  const previous = compactDay(select.value);
  select.innerHTML = [...REVIEW_DATES].reverse().map(day =>
    `<option value="${day}">${dayText(day)}${
      compactDay(LIVE_DATA?.date) === day ? ' · 实时' : ''
    }</option>`).join('');
  const target = (
    preferLive && liveEligible
      ? compactDay(LIVE_DATA.date)
      : REVIEW_DATES.includes(previous)
        ? previous : REVIEW_DATES.at(-1)
  );
  if (target) select.value = target;
  renderDailyReview();
}

function moveReviewDate(offset) {
  const current = compactDay($('#review-date').value);
  const index = REVIEW_DATES.indexOf(current);
  const target = REVIEW_DATES[index + offset];
  if (!target) return;
  $('#review-date').value = target;
  renderDailyReview();
}

const reviewAuditLabels = {
  validated_history: ['历史冻结回放', 'ready'],
  validated_paper_fill: ['模拟成交', 'ready'],
  validated_paper_signal: ['模拟信号', 'ready'],
  current_policy_candidate: ['候选待买点', 'warning'],
  evidence_quarantined: ['证据隔离', 'warning'],
  invalidated_after_delivery: ['盘后审计作废', 'error'],
};
const reviewReasonLabels = {
  risk_off_execution_gate_bug: '弱市执行门控缺陷',
  retired_entry_policy_not_accepted_236: '旧入场规则不符合现行2/3/6板块口径',
  entry_support_failed: '入场支撑失效',
  unresolved_exit_total_loss: '持仓风险退出',
  weakness: '09:35弱势退出',
  trailing: '最大浮盈回撤退出',
  trend_break: '趋势破坏退出',
};

function reviewRows(day, strategyId) {
  return (DATA.production_strategy_review?.rows || []).filter(row =>
    compactDay(row.day) === day && row.strategy_id === strategyId);
}

function reviewMoment(value, price) {
  if (!value && !finiteNumber(price)) return '<span class="muted">--</span>';
  let stamp = '--';
  if (value) {
    const parsed = new Date(value);
    stamp = Number.isNaN(parsed.getTime())
      ? String(value).replace('T', ' ').slice(0, 19)
      : parsed.toLocaleString('zh-CN', {
        timeZone: 'Asia/Shanghai',
        hour12: false,
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
  }
  return `<strong class="review-moment">${escapeHtml(stamp)}</strong>${
    finiteNumber(price)
      ? `<small>¥${Number(price).toFixed(2)}</small>` : ''
  }`;
}

function renderStrategyReview(day, strategyId, tableSelector, statusSelector) {
  const rows = reviewRows(day, strategyId);
  const daily = DATA.production_strategy_review?.daily?.[day]?.[strategyId]
    || { status: 'cash', detail: '当日无有效最终推荐', count: 0 };
  const status = $(statusSelector);
  status.textContent = rows.length ? `${rows.length}条记录` : '空仓';
  status.className = `status ${
    daily.status === 'invalidated' ? 'error'
      : daily.status === 'selected' ? 'ready' : ''
  }`.trim();
  const table = $(tableSelector);
  table.innerHTML = `<thead><tr>
    <th>选股</th><th>信号 / 买入</th><th>卖出</th>
    <th>推荐理由</th><th>审计状态</th>
    </tr></thead><tbody>${rows.length
    ? rows.map(row => {
      const audit = reviewAuditLabels[row.audit_status]
        || [row.audit_status || '--', ''];
      const auditReason = reviewReasonLabels[row.audit_reason]
        || row.audit_reason || '';
      const exitReason = reviewReasonLabels[row.exit_reason]
        || row.exit_reason || '';
      const invalidated = row.audit_status === 'invalidated_after_delivery';
      return `<tr class="${invalidated ? 'review-invalidated' : ''}">
        <td data-label="选股">
          <div class="strategy-stock">
            <strong>${escapeHtml(row.name || row.code)}</strong>
            <span>${escapeHtml(row.code)}</span>
            ${row.grade ? `<small>${escapeHtml(row.grade)}级</small>` : ''}
          </div>
        </td>
        <td data-label="信号 / 买入">
          ${reviewMoment(row.buy_at || row.signal_at, row.buy_price)}
          ${invalidated
            ? '<small class="audit-note">当时已推送，现已作废</small>' : ''}
        </td>
        <td data-label="卖出">
          ${reviewMoment(row.sell_at, row.sell_price)}
          ${exitReason
            ? `<small>${escapeHtml(exitReason)}</small>` : ''}
        </td>
        <td data-label="推荐理由" class="review-reason">${
          escapeHtml(row.recommendation_reason || '--')}</td>
        <td data-label="审计状态">
          <span class="audit-badge ${audit[1]}">${
            escapeHtml(audit[0])}</span>
          ${auditReason
            ? `<small class="audit-note">${escapeHtml(auditReason)}</small>`
            : ''}
          ${finiteNumber(row.net_return)
            ? `<small class="${tone(row.net_return)}">净收益 ${
              signedPct(row.net_return)}</small>` : ''}
        </td>
      </tr>`;
    }).join('')
    : `<tr><td colspan="5" class="review-empty">${
      escapeHtml(daily.detail || '当日无有效最终推荐')}</td></tr>`
  }</tbody>`;
}

function renderDailyReview() {
  const day = compactDay($('#review-date').value);
  if (!day) return;
  const qinlongRows = reviewRows(day, 'qinlong');
  const falconRows = reviewRows(day, 'falcon');
  const invalidated = [...qinlongRows, ...falconRows].filter(
    row => row.audit_status === 'invalidated_after_delivery',
  );
  const completed = [...qinlongRows, ...falconRows].filter(
    row => row.sell_at,
  );
  $('#review-day-title').textContent = dayText(day);
  $('#review-kpis').innerHTML = [
    ...(DATA.system_profile?.strategy === 'qinlong' ? [
      kpi('擒龙选股', qinlongRows.length ? `${qinlongRows.length}只` : '空仓',
        DATA.production_strategy_review?.daily?.[day]?.qinlong?.detail || ''),
    ] : [
      kpi('猎鹰选股', falconRows.length ? `${falconRows.length}只` : '空仓',
        DATA.production_strategy_review?.daily?.[day]?.falcon?.detail || ''),
    ]),
    kpi('完成买卖', `${completed.length}笔`, '已同时记录买入与卖出时间'),
    kpi('审计作废', `${invalidated.length}笔`,
      invalidated.length ? '保留原推送并标明纠正结论' : '当日无作废信号',
      invalidated.length ? 'loss' : ''),
  ].join('');
  renderStrategyReview(
    day, 'qinlong', '#review-qinlong', '#review-qinlong-status',
  );
  renderStrategyReview(
    day, 'falcon', '#review-falcon', '#review-falcon-status',
  );
  const index = REVIEW_DATES.indexOf(day);
  $('#review-prev').disabled = index <= 0;
  $('#review-next').disabled =
    index < 0 || index >= REVIEW_DATES.length - 1;
}

function hotRankDay(day) {
  return (DATA.ths_hot_rank_history?.days || []).find(
    row => compactDay(row.day) === compactDay(day),
  );
}

function selectedHotRankStock(query) {
  const normalized = String(query || '').trim().toLowerCase();
  if (!normalized) return null;
  let partial = null;
  const days = DATA.ths_hot_rank_history?.days || [];
  for (let dayIndex = days.length - 1; dayIndex >= 0; dayIndex -= 1) {
    for (const row of days[dayIndex].rows || []) {
      const code = String(row[1] || '');
      const name = String(row[2] || '');
      if (
        code.toLowerCase() === normalized
        || name.toLowerCase() === normalized
      ) {
        return { code, name };
      }
      if (
        !partial
        && (
          code.toLowerCase().includes(normalized)
          || name.toLowerCase().includes(normalized)
        )
      ) {
        partial = { code, name };
      }
    }
  }
  return partial;
}

function hotRankAppearances(stock) {
  if (!stock) return [];
  return (DATA.ths_hot_rank_history?.days || []).flatMap(day => {
    const row = (day.rows || []).find(
      item => String(item[1]) === stock.code,
    );
    return row ? [{
      day: compactDay(day.day),
      rank: Number(row[0]),
      code: String(row[1]),
      name: String(row[2] || stock.name),
    }] : [];
  });
}

function renderHotRankChart(dayData, stock) {
  const chartNode = $('#hot-rank-chart');
  if (!chartNode || typeof echarts === 'undefined') return;
  HOT_RANK_CHART ||= echarts.init(chartNode);
  const history = hotRankAppearances(stock);
  if (stock && history.length) {
    const ranks = history.map(row => row.rank);
    const latest = history.at(-1);
    const average = ranks.reduce((sum, rank) => sum + rank, 0) / ranks.length;
    $('#hot-rank-chart-title').textContent =
      `${stock.name} ${stock.code}`;
    $('#hot-rank-chart-subtitle').textContent = '历史上榜排名轨迹';
    $('#hot-rank-stock-status').textContent = `${history.length}次上榜`;
    $('#hot-rank-stock-status').className = 'status ready';
    $('#hot-rank-stock-kpis').innerHTML = [
      `<div><span>上榜次数</span><strong>${history.length}</strong></div>`,
      `<div><span>最佳排名</span><strong>#${Math.min(...ranks)}</strong></div>`,
      `<div><span>平均排名</span><strong>#${average.toFixed(1)}</strong></div>`,
      `<div><span>最近上榜</span><strong>${dayText(latest.day)} · #${
        latest.rank}</strong></div>`,
    ].join('');
    $('#hot-rank-stock-history').innerHTML = `<thead><tr>
      <th>日期</th><th>排名</th></tr></thead>
      <tbody>${[...history].reverse().slice(0, 30).map(row => `<tr>
        <td>${dayText(row.day)}</td><td>#${row.rank}</td>
      </tr>`).join('')}</tbody>`;
    HOT_RANK_CHART.setOption({
      animationDuration: 260,
      backgroundColor: 'transparent',
      grid: { left: 42, right: 18, top: 24, bottom: 48 },
      tooltip: {
        trigger: 'axis',
        formatter: params => {
          const point = params[0];
          return `${dayText(point.axisValue)}<br>热榜 #${point.value}`;
        },
      },
      xAxis: {
        type: 'category',
        data: history.map(row => row.day),
        axisLabel: {
          color: '#87949a',
          formatter: value => `${value.slice(4, 6)}-${value.slice(6)}`,
        },
        axisLine: { lineStyle: { color: '#344047' } },
      },
      yAxis: {
        type: 'value',
        inverse: true,
        min: 1,
        max: 100,
        axisLabel: { color: '#87949a', formatter: value => `#${value}` },
        splitLine: { lineStyle: { color: '#263138' } },
      },
      dataZoom: history.length > 45
        ? [{ type: 'inside' }, {
          type: 'slider',
          height: 16,
          bottom: 8,
          borderColor: '#344047',
          fillerColor: 'rgba(85, 197, 199, .18)',
          textStyle: { color: '#87949a' },
        }] : [],
      series: [{
        type: 'line',
        data: ranks,
        symbolSize: 7,
        lineStyle: { color: '#55c5c7', width: 2 },
        itemStyle: { color: '#e5b94f' },
      }],
    }, true);
    return;
  }

  const topRows = (dayData?.rows || []).slice(0, 20);
  $('#hot-rank-chart-title').textContent = '当日热度分布';
  $('#hot-rank-chart-subtitle').textContent = 'Top20 排名';
  $('#hot-rank-stock-status').textContent = dayData ? 'Top20' : '--';
  $('#hot-rank-stock-status').className = 'status';
  $('#hot-rank-stock-kpis').innerHTML = '';
  $('#hot-rank-stock-history').innerHTML = '';
  HOT_RANK_CHART.setOption({
    animationDuration: 260,
    backgroundColor: 'transparent',
    grid: { left: 88, right: 38, top: 12, bottom: 26 },
    tooltip: {
      trigger: 'item',
      formatter: params => `${escapeHtml(params.name)}<br>热榜 #${
        101 - params.value}`,
    },
    xAxis: {
      type: 'value',
      min: 80,
      max: 100,
      axisLabel: { show: false },
      splitLine: { lineStyle: { color: '#263138' } },
    },
    yAxis: {
      type: 'category',
      inverse: true,
      data: topRows.map(row => row[2] || row[1]),
      axisLabel: { color: '#aeb9be', width: 72, overflow: 'truncate' },
      axisLine: { lineStyle: { color: '#344047' } },
    },
    series: [{
      type: 'bar',
      data: topRows.map(row => ({
        value: 101 - Number(row[0]),
        itemStyle: {
          color: Number(row[0]) <= 3 ? '#e5b94f' : '#3f8f95',
        },
        label: {
          show: true,
          position: 'right',
          color: '#cbd6da',
          formatter: `#${row[0]}`,
        },
      })),
      barMaxWidth: 12,
    }],
  }, true);
}

function renderHotRank() {
  const history = DATA.ths_hot_rank_history;
  if (!history) return;
  const day = compactDay($('#hot-rank-date').value || HOT_RANK_DATES.at(-1));
  const dayData = hotRankDay(day);
  if (!dayData) return;
  const query = $('#hot-rank-search').value.trim().toLowerCase();
  const rows = (dayData.rows || []).filter(row => (
    !query
    || String(row[1]).toLowerCase().includes(query)
    || String(row[2] || '').toLowerCase().includes(query)
  ));
  $('#hot-rank-day-title').textContent = dayText(day);
  $('#hot-rank-kpis').innerHTML = [
    kpi('历史交易日', String(history.sessions),
      `${dayText(history.from_day)} - ${dayText(history.through_day)}`),
    kpi('历史记录', Number(history.rows).toLocaleString('zh-CN'),
      '每日严格 Top100'),
    kpi('当日榜首', dayData.rows[0]?.[2] || '--',
      dayData.rows[0] ? `${dayData.rows[0][1]} · #1` : ''),
    kpi('当前筛选', `${rows.length}只`,
      query ? `搜索：${$('#hot-rank-search').value.trim()}` : '当日完整榜单'),
  ].join('');
  $('#hot-rank-count').textContent = `${rows.length} / 100`;
  $('#hot-rank-table').innerHTML = `<thead><tr>
    <th>排名</th><th>股票</th><th>代码</th></tr></thead>
    <tbody>${rows.length ? rows.map(row => `<tr>
      <td>#${row[0]}</td>
      <td><button class="hot-rank-stock-button" type="button"
        data-code="${escapeHtml(row[1])}" data-name="${escapeHtml(row[2])}">
        ${escapeHtml(row[2] || row[1])}</button></td>
      <td>${escapeHtml(row[1])}</td>
    </tr>`).join('') : '<tr><td colspan="3">当日榜单无匹配股票</td></tr>'
  }</tbody>`;
  document.querySelectorAll('.hot-rank-stock-button').forEach(button =>
    button.addEventListener('click', () => {
      $('#hot-rank-search').value = button.dataset.code;
      renderHotRank();
    }));
  renderHotRankChart(dayData, selectedHotRankStock(query));
  const index = HOT_RANK_DATES.indexOf(day);
  $('#hot-rank-prev').disabled = index <= 0;
  $('#hot-rank-next').disabled =
    index < 0 || index >= HOT_RANK_DATES.length - 1;
}

function moveHotRankDate(offset) {
  const current = compactDay($('#hot-rank-date').value);
  const index = HOT_RANK_DATES.indexOf(current);
  const target = HOT_RANK_DATES[index + offset];
  if (!target) return;
  $('#hot-rank-date').value = target;
  renderHotRank();
}

function initHotRank() {
  const history = DATA.ths_hot_rank_history;
  if (!history) return;
  HOT_RANK_DATES = (history.days || []).map(row => compactDay(row.day));
  $('#hot-rank-date').innerHTML = [...HOT_RANK_DATES].reverse().map(day =>
    `<option value="${day}">${dayText(day)}</option>`).join('');
  if (HOT_RANK_DATES.length) {
    $('#hot-rank-date').value = HOT_RANK_DATES.at(-1);
  }
  renderHotRank();
}

const hotHistoryLabels = {
  market_blocked: '历史选股', gate_unknown: '历史选股 · 证据不足',
  simulated_closed: '独立收益已结算', simulated_open: '独立测算 · 待退出',
  production_recommendation: '生产正式推荐',
  production_candidate: '生产观察候选',
};

function unifiedFalconHistory(archive, production) {
  const daily = (production?.daily || []).map(row => ({
    ...row, day: compactDay(row.day), source: 'production',
    protocol_revision: production.protocol_revision,
  }));
  const productionRows = (production?.rows || []).map((row, index) => {
    const recommended = row.selection_status === 'production_runtime_recommendation';
    return {
      ...row, day: compactDay(row.day), source: 'production',
      protocol_revision: production.protocol_revision,
      status: recommended ? 'production_recommendation' : 'production_candidate',
      selection_order: index + 1, signal_time: row.signal_at,
      tier: row.recommendation_rating || row.grade || '--',
      gate: { allow_new_buy: recommended },
      // Selection evidence has no independent archived trade return.
      net_return: null, unrealized_return: null,
    };
  });
  const covered = new Set([...daily, ...productionRows].map(row => row.day));
  const rows = [
    ...(archive?.rows || []).filter(row => !covered.has(compactDay(row.day)))
      .map(row => ({ ...row,
        ...(row.status === 'market_blocked' ? row.counterfactual || {} : {}),
        rule_status: row.status,
        hypothetical: row.status === 'market_blocked',
        day: compactDay(row.day), source: 'archive',
        protocol_revision: archive.protocol_revision })),
    ...productionRows,
  ].sort((a, b) => b.day.localeCompare(a.day)
    || String(a.signal_at || a.signal_time || '').localeCompare(
      String(b.signal_at || b.signal_time || ''))
    || a.selection_order - b.selection_order);
  const days = [
    ...(archive?.days || []).filter(row => !covered.has(compactDay(row.day)))
      .map(row => ({ ...row, day: compactDay(row.day), source: 'archive',
        protocol_revision: archive.protocol_revision })),
    ...daily,
  ].sort((a, b) => a.day.localeCompare(b.day));
  return { rows, days };
}

function falconRuleLabels(row) {
  const labels = [...(row.rule_triggers || [])];
  const gate = row.market_gate || row.gate;
  if (gate?.state === 'unavailable' || gate?.gate_known === false) {
    labels.push('市场规则数据未就绪');
  } else if (gate?.allow_new_buy === false) {
    labels.push(gate.reason === 'previous_mainboard_multi_count_ge20'
      ? '连板拥挤：前日主板至少两连板家数≥20' : '量能 / 双指数趋势条件未通过');
  }
  if (row.abnormal_risk?.serious_warning) labels.push('严重异动告警（估算 / 公告）');
  if (row.peak_risk?.warning) labels.push('挑战旧峰');
  if (row.peer_risk?.warning) labels.push('同伴负反馈');
  if (row.explosion_risk?.warning) labels.push('两板爆量高开');
  return [...new Set(labels)];
}

function falconRuleCell(row) {
  const labels = falconRuleLabels(row);
  return labels.length ? labels.map(label =>
    `<small class="risk-caution">⚠ ${escapeHtml(label)}</small>`).join('')
    : '<small class="risk-neutral">已计算项未记录触发规则</small>';
}

function productionFalconCells(row) {
  const price = finiteNumber(row.buy_price)
    ? `参考价 ¥${Number(row.buy_price).toFixed(2)}` : '参考价未记录';
  return `<tr>
    <td>${escapeHtml(dayText(row.day))}<small>${escapeHtml(dateTime(row.signal_at))}</small></td>
    <td><strong>${escapeHtml(row.name || row.code)}</strong><small>${
      escapeHtml(row.code)} · ${escapeHtml(row.source_channel_name || row.sector_name || '猎鹰')}</small></td>
    <td class="review-reason">${falconRuleCell(row)}<small>${
      escapeHtml(row.recommendation_reason || '--')}</small></td>
    <td><span class="audit-badge ${row.gate.allow_new_buy ? 'ready' : 'warning'}">${
      hotHistoryLabels[row.status]}</span><small>生产记录 · ${
      escapeHtml(row.protocol_revision)}</small></td>
    <td>${finiteNumber(row.hot_rank) ? `热榜 #${row.hot_rank}` : '--'}<small>${
      finiteNumber(row.previous_hot_rank) ? `前2日 #${row.previous_hot_rank}` : ''}</small></td>
    <td class="hot-history-auction-amount">${compactCny(row.auction_amount)}<small>${
      finiteNumber(row.auction_amount_ratio_20d)
        ? `20日比 ${Number(row.auction_amount_ratio_20d).toFixed(2)}x` : ''}</small></td>
    <td>${row.gate.allow_new_buy ? '正式机会已记录' : '观察记录'}<small>${
      escapeHtml(row.recommendation_rating || row.grade || '--')}${
      finiteNumber(row.target_position) ? ` · 仓位 ${pct(row.target_position)}` : ''}</small></td>
    <td>${price}<small>${row.gate.allow_new_buy ? '推荐不等于成交' : '候选未入场'}；独立模拟买卖未测算</small></td>
    <td>--<small>不计历史测算收益</small></td>
  </tr>`;
}

function hotHistoryGateText(row) {
  if (!row.gate_known) return '市场数据不足，暂停新买入';
  const amount = `前日 ${Number(row.previous_amount_trillion).toFixed(3)}万亿`;
  const average = `3日均额 ${Number(row.average3_trillion).toFixed(3)}万亿`;
  const trends = `沪 / 深在60日线上：${row.sh_above_ma60 ? '是' : '否'} / ${row.sz_above_ma60 ? '是' : '否'}`;
  return `${amount}；${average}；${trends}`;
}

function hotHistoryRiskCell(risk) {
  const labels = {
    notice_known: ['⚠ 已披露严重异动', 'risk-alert'],
    notice_same_day: ['⚠ 当日严重异动公告 · 时点待核验', 'risk-caution'],
    threshold_reached: ['⚠ 严重异动门槛已达（估算）', 'risk-alert'],
    threshold_reachable: ['⚠ 严重异动临界风险（估算）', 'risk-caution'],
    legacy_warning: ['⚠ 涨幅风险 · 旧规则期代理', 'risk-caution'],
    legacy_clear: ['旧规则期 · 未命中涨幅门槛', 'risk-neutral'],
    no_threshold_warning: ['未命中测算门槛', 'risk-neutral'],
    unavailable: ['风险证据不足', 'risk-caution'],
    not_started: ['规则起算窗口不足', 'risk-neutral'],
  };
  const label = labels[risk?.status] || labels.unavailable;
  const compactLabels = {
    notice_known: '⚠ 公告风险', notice_same_day: '⚠ 当日公告',
    threshold_reached: '⚠ 门槛已达', threshold_reachable: '⚠ 临界风险',
    legacy_warning: '⚠ 涨幅代理', legacy_clear: '旧规则代理',
    no_threshold_warning: '未达门槛', unavailable: '证据不足', not_started: '起算不足',
  };
  const compactLabel = compactLabels[risk?.status] || '证据不足';
  if (!risk) return `<span class="${label[1]}" title="${escapeHtml(label[0])}">${compactLabel}</span>`;
  const windows = (risk.windows || []).map(window => window.status !== 'available'
    ? `<small>${window.sessions}日：${window.status === 'not_started' ? '起算窗口不足' : '行情证据不足'}</small>`
    : `<small>${window.sessions}日偏离估算 ${signedPct(window.opening_deviation)} / 门槛 ${pct(window.threshold)}；触发价 ¥${Number(window.trigger_price).toFixed(2)}，距竞价 ${signedPct(window.room_from_open)}${window.reached ? ' · 已达门槛' : window.reachable ? ' · 涨停价可达' : ''}</small>`).join('');
  const notices = (risk.notice_evidence || []).map(row =>
    `<small>公告 ${escapeHtml(dayText(row.notice_date))}${row.timing === 'same_day_time_unverified' ? '（当日发布时间待核验，不能认定竞价前已知）' : '（早于选股日）'}；服务商提示区间 ${escapeHtml(dayText(row.valid_from))}—${escapeHtml(dayText(row.valid_through))}</small><small>${escapeHtml(row.reason || '')}</small>`).join('');
  return `<details><summary class="${label[1]}" title="${escapeHtml(label[0])}">${escapeHtml(compactLabel)}</summary><small class="risk-caption">${escapeHtml(label[0])}</small>${notices}${windows}
    <small>${escapeHtml(risk.index_name)}按 ${escapeHtml(dayText(risk.reference_day))}收盘价不变估算；当日涨停价 ¥${Number(risk.exchange_limit_up).toFixed(2)}。</small>
    <small>${risk.legacy ? '早于2023-04-10，只作涨幅风险代理。' : '门槛估算不等于交易所正式认定。'}历史公告归档不完整，未命中不等于无风险。</small></details>`;
}

function hotHistoryPeakCell(risk) {
  if (!risk || risk.status === 'unavailable') return '<span class="risk-neutral" title="挑战旧峰形态证据不足">旧峰待核验</span>';
  if (!risk.warning) return '';
  const label = risk.status === 'first_challenge' ? '⚠ 首次挑战旧峰'
    : risk.status === 'repeat_challenge' ? '⚠ 再次挑战旧峰' : '⚠ 挑战旧峰';
  const price = value => finiteNumber(value) ? `¥${Number(value).toFixed(2)}` : '待核验';
  return `<details><summary class="risk-caution">${escapeHtml(label)}</summary>
    <small>旧峰 ${escapeHtml(dayText(risk.peak_day))} · ${price(risk.peak_price)}（折算到选股日价格口径）</small>
    <small>回调低点 ${escapeHtml(dayText(risk.trough_day))}；收盘回撤 ${pct(risk.drawdown)}</small>
    <small>竞价 ${price(risk.auction_price)}；距旧峰 ${signedPct(risk.distance)}；±2%范围 ${price(risk.lower_price)}—${price(risk.upper_price)}</small>
    <small>前30个已完成交易日，上涨至少15%形成旧峰、随后收盘回撤至少5%并恢复。${risk.prior_recovered_peak === false ? '回调后此前未再试探旧峰±2%，本次为首次挑战。' : risk.prior_recovered_peak === true ? '回调后此前已试探旧峰±2%，本次为再次挑战。' : '首次或再次挑战证据待核验。'}</small>
    <small>形态观察提示，不是严重异动监管认定；不拦截买入，不改变退出和逐股收益。</small></details>`;
}

function hotHistoryPeerCell(risk) {
  if (!risk || risk.status === 'unavailable') return '<span class="risk-neutral" title="同伴竞价或历史行情不足，无法判断">同伴待核验</span>';
  if (!risk.warning) return '';
  const members = (risk.members || []).map(a => `<small>${escapeHtml(a.name || a.code)}（${escapeHtml(a.code)}）· 前日#${a.prior_rank} · 20日${signedPct(a.prior_return20)} · 竞价${signedPct(a.gap)}</small>`).join('');
  return `<details><summary class="risk-caution">⚠ 同伴负反馈</summary>
    <small>${risk.negative_count}/${risk.observed_count}只低开≥3%，占比${pct(risk.negative_share)}；同伴${risk.peer_count}只。</small>
    ${members}<small>前日Top10中，20日涨幅≥15%的最强5只，排除本股；至少2只且竞价覆盖≥80%，低开比例&gt;50%提示。</small>
    <small>热榜强势同伴观察，仅提示，不拦截买入，不改变逐股收益。</small></details>`;
}

function hotHistoryExplosionCell(risk) {
  if (!risk || risk.status === 'unavailable') return '<span class="risk-neutral" title="连板或竞价证据不足，无法判断">两板待核验</span>';
  if (!risk.warning) return '';
  return `<details><summary class="risk-caution">⚠ 两板爆量高开</summary>
    <small>前日精确${risk.streak}连板；竞价额/此前20次中位数 ${Number(risk.auction_ratio20).toFixed(2)}倍；高开${signedPct(risk.auction_gap)}。</small>
    <small>精确两板、竞价≥5倍、高开3%—5%。历史跨年稳定性未通过，仅观察，不拦截买入、不调整仓位或退出。</small></details>`;
}

function renderHotHistory() {
  const h = suffix => $(`#hot-history-${suffix}`);
  if (!HOT_HISTORY) {
    h('notice').textContent = '正在读取2020年至今统一重算名单…';
    h('table').innerHTML = '';
    return;
  }
  const history = HOT_HISTORY;
  const performance = DATA?.falcon_performance;
  const scope = $('#falcon-performance-scope');
  if (!scope.options.length && performance?.periods) {
    scope.innerHTML = performance.periods.map(row =>
      `<option value="${escapeHtml(row.key)}">${escapeHtml(row.name)} · ${
        dayText(row.from_day)}—${dayText(row.through_day)}</option>`).join('');
    scope.value = performance.default_scope;
  }
  const account = performance?.periods?.find(row => row.key === scope.value);
  const range = account ? `${dayText(account.from_day)} — ${dayText(account.through_day)}` : '暂无可核验账户统计';
  $('#falcon-performance-range').textContent = range;
  const comparison = account?.timing_comparison;
  const timingNote = comparison?.old_95 && comparison?.old_100 && comparison?.rotation_95
    ? ` 同期对照：旧买后卖时序95%收益${pct(comparison.old_95.net_return)}（${comparison.old_95.closed_trades}笔）、100%收益${pct(comparison.old_100.net_return)}（${comparison.old_100.closed_trades}笔）；先卖后买换仓95%收益${pct(comparison.rotation_95.net_return)}、100%收益${pct(account.net_return)}。`
    : '';
  $('#falcon-performance-notice').textContent = account
    ? `${account.basis}${timingNote} 全部指标采用所选账户的同一区间。核心＋热榜组合的100%仓位结果尚未核验，旧95%归档仅作历史参考。`
    : '账户统计证据暂不可用。';
  h('status').textContent = `${dayText(history.start_day)} — ${dayText(history.end_day)}`;
  h('status').className = 'status ready';
  h('date').max = dayText(history.end_day);
  h('notice').textContent = `下方仅列热榜通道的逐股记录。${history.return_basis} ${
    history.limitations} 逐股收益独立计算，不相加为账户收益；年份、日期和股票筛选只筛名单。`;
  const year = h('year').value;
  const date = compactDay(h('date').value);
  const search = h('search').value.trim().toLowerCase();
  const result = h('result').value;
  const risk = h('risk').value;
  const dateMatches = row => (year === 'all' || row.day.startsWith(year))
    && (!date || row.day === date);
  const rows = history.rows.filter(row => {
    if (!dateMatches(row) || (result !== 'all' && row.tier !== result)) return false;
    if (search && !`${row.code} ${row.name}`.toLowerCase().includes(search)) return false;
    const labels = falconRuleLabels(row);
    if (risk === 'all') return true;
    if (risk === 'triggered') return labels.length > 0;
    if (risk === 'market') return labels.some(x => x.includes('量能') || x.includes('市场规则'));
    if (risk === 'crowding') return labels.some(x => x.includes('连板拥挤'));
    if (risk === 'peak') return row.peak_risk?.warning;
    if (risk === 'first_peak') return row.peak_risk?.status === 'first_challenge';
    if (risk === 'peer') return row.peer_risk?.warning;
    if (risk === 'peer_unknown') return !row.peer_risk || row.peer_risk.status === 'unavailable';
    if (risk === 'explosion') return row.explosion_risk?.warning;
    if (risk === 'explosion_unknown') return !row.explosion_risk || row.explosion_risk.status === 'unavailable';
    if (risk === 'serious') return row.abnormal_risk?.serious_warning;
    if (risk === 'notice') return row.abnormal_risk?.notice_evidence?.length;
    if (risk === 'threshold') return row.abnormal_risk?.warnings?.some(x =>
      ['threshold_reached', 'threshold_reachable'].includes(x));
    if (risk === 'legacy') return row.abnormal_risk?.status === 'legacy_warning';
    return !row.abnormal_risk || row.abnormal_risk.status === 'unavailable';
  }).sort((a, b) => a.day.localeCompare(b.day) || a.selection_order - b.selection_order);
  const days = history.days.filter(dateMatches);
  const incomplete = days.filter(row => row.status !== 'verified');
  h('count').textContent = `显示 ${rows.length} 条 / 全期 ${history.rows.length} 条`;
  h('kpis').innerHTML = [
    kpi('累计收益率', account?.status === 'factor_unknown' ? '--'
      : signedPct(account?.net_return), account?.name || '暂无证据',
      tone(account?.net_return)),
    kpi('最大回撤', account?.status === 'factor_unknown' ? '--'
      : pct(account?.maximum_drawdown), range, 'loss'),
    kpi('期末资产', account ? money(account.final_equity) : '--',
      account ? `初始${compactCny(account.initial_cash)} · ${account.closed_trades}笔已平仓` : ''),
    kpi('个股收益已结算', `${rows.filter(r => finiteNumber(r.net_return)).length} / ${rows.length}`,
      '每次入选独立计算，已扣买卖费用'),
  ].join('');
  const missingByYear = Object.entries(incomplete.reduce((out, row) => {
    const key = row.day.slice(0, 4); out[key] = (out[key] || 0) + 1; return out;
  }, {})).map(([key, value]) => `${key}年${value}日`).join('、');
  h('day-note').textContent = date
    ? (!days.length ? '所选日期不在当前年份或交易日范围内。'
      : days[0]?.status !== 'verified' ? '该日数据不足，名单可能不完整。'
      : rows.length ? `该日符合策略 ${rows.length} 只。` : '该日完整筛选未发现符合策略股票。')
    : `数据缺口：${missingByYear || '无'}。名单保留证据完整的入选股；板块均标记“未计算”。`;
  const returnLabels = {closed: '已结算', open: '待退出',
    entry_unknown: '买入分钟证据不足', factor_unknown: '除权证据不足'};
  h('table').innerHTML = `<thead><tr><th>选股日期</th><th>股票</th>
    <th>个股净收益率</th><th>卖出日期 / 时间</th><th>级别</th>
    <th>触发规则 / 风险提示</th><th>板块</th>
    </tr></thead><tbody>${rows.length ? rows.map(row => `<tr>
      <td>${escapeHtml(dayText(row.day))}${row.selection_coverage === 'partial'
        ? '<small>本股已确认，当日名单可能不全</small>' : ''}</td>
      <td><strong>${escapeHtml(row.name)}</strong><small>${escapeHtml(row.code)}</small></td>
      <td class="${tone(row.net_return)}"><strong>${signedPct(row.net_return)}</strong>
        <small>${escapeHtml(returnLabels[row.return_status] || '收益待核验')}${
          row.return_status === 'open' && finiteNumber(row.unrealized_return)
            ? ` · 浮动 ${signedPct(row.unrealized_return)}` : ''}</small></td>
      <td>${row.sell_day ? escapeHtml(dayText(row.sell_day)) : '--'}
        <small>${row.sell_time ? `${row.sell_time.slice(0,2)}:${row.sell_time.slice(2)}` : ''}${
          row.deferred_exit_days?.length ? ` · 延后${row.deferred_exit_days.length}个交易日` : ''}</small></td>
      <td>${escapeHtml(row.tier)}</td>
      <td class="review-reason">${falconRuleCell(row)}${
        row.abnormal_risk ? hotHistoryRiskCell(row.abnormal_risk) : '<small>严重异动未计算</small>'}${
        row.peak_risk ? hotHistoryPeakCell(row.peak_risk) : '<small>旧峰未计算</small>'}${
        row.peer_risk ? hotHistoryPeerCell(row.peer_risk) : '<small>同伴未计算</small>'}${
        row.explosion_risk ? hotHistoryExplosionCell(row.explosion_risk) : '<small>两板未计算</small>'}</td>
      <td>未计算</td></tr>`).join('') : '<tr><td colspan="7" class="empty">当前筛选无符合策略股票</td></tr>'}</tbody>`;
}

function renderLegacyHotHistory() {
  const history = unifiedFalconHistory(HOT_HISTORY, DATA?.falcon_policy_history);
  const dates = [...history.days, ...history.rows].map(row => row.day).sort();
  $('#hot-history-date').max = dayText(dates.at(-1));
  $('#hot-history-status').textContent = dates.length
    ? `${dayText(dates[0])} — ${dayText(dates.at(-1))}` : '暂无记录';
  $('#hot-history-status').className = `status ${dates.length ? 'ready' : ''}`;
  $('#hot-history-notice').textContent =
      `当前生产协议：${DATA?.falcon_protocol_revision || '--'}。历史研究协议：${
        HOT_HISTORY?.protocol_revision || '暂不可用'}。两者入口与质量规则部分沿用，但当前 v12 增加三层推荐、拥挤及个股门控，准入与收益口径并不完全一致。统一展示未按 v12 重跑历史，也不合并计算收益。${
        HOT_HISTORY ? ` ${HOT_HISTORY.rule || ''} ${HOT_HISTORY.basis || ''} ${
          HOT_HISTORY.limitations || ''}` : ' 历史归档未读取成功，当前仍展示生产记录。'}`;
  const h = suffix => $(`#hot-history-${suffix}`);
  const year = h('year').value;
  const date = h('date').value.replaceAll('-', '');
  const result = h('result').value;
  const search = h('search').value.trim().toLowerCase();
  const riskFilter = h('risk').value;
  const dateMatches = row => (year === 'all' || row.day.startsWith(year)) && (!date || row.day === date);
  const days = history.days.filter(dateMatches);
  const comparison = history.rows.filter(row => dateMatches(row)
    && (!search || `${row.code} ${row.name} ${row.sector_name || ''} ${
      row.source_channel_name || ''}`.toLowerCase().includes(search)));
  const base = comparison;
  const rows = base.filter(row => result === 'all'
    || (result === 'profit' ? finiteNumber(row.net_return) && row.net_return > 0
      : result === 'loss' ? finiteNumber(row.net_return) && row.net_return < 0
      : result === 'archive' ? row.source === 'archive' : row.status === result)).filter(row => {
        const risk = row.abnormal_risk;
        if (riskFilter === 'all') return true;
        const rules = falconRuleLabels(row);
        if (riskFilter === 'triggered') return rules.length > 0;
        if (riskFilter === 'market') return rules.some(label => label.includes('量能') || label.includes('市场规则数据'));
        if (riskFilter === 'crowding') return rules.some(label => label.includes('连板拥挤'));
        if (riskFilter === 'serious') return risk?.serious_warning;
        if (riskFilter === 'notice') return risk?.notice_evidence?.length;
        if (riskFilter === 'threshold') return risk?.warnings?.some(w => ['threshold_reached', 'threshold_reachable'].includes(w));
        if (riskFilter === 'legacy') return risk?.status === 'legacy_warning';
        if (riskFilter === 'peak') return row.peak_risk?.warning;
        if (riskFilter === 'first_peak') return row.peak_risk?.status === 'first_challenge';
        if (riskFilter === 'peer') return row.peer_risk?.warning;
        if (riskFilter === 'peer_unknown') return row.peer_risk?.status === 'unavailable';
        if (riskFilter === 'explosion') return row.explosion_risk?.warning;
        if (riskFilter === 'explosion_unknown') return row.explosion_risk?.status === 'unavailable';
        return !risk || risk.status === 'unavailable';
      }).sort((a, b) => b.day.localeCompare(a.day)
        || (a.source === 'production' && b.source === 'production'
          ? String(a.signal_at || '').localeCompare(String(b.signal_at || ''))
          : a.selection_order - b.selection_order));
  h('count').textContent = `${rows.length}条 · ${days.length}个交易日`;
  h('kpis').innerHTML = [
    kpi('生产正式推荐', `${base.filter(row => row.status === 'production_recommendation').length}条`, '签名生产机会，推荐不等于成交'),
    kpi('生产观察候选', `${base.filter(row => row.status === 'production_candidate').length}条`, '风险规则附在股票旁，保留全部签名候选'),
    kpi('历史研究记录', `${base.filter(row => row.source === 'archive').length}条`, '同日有生产结论时，旧代理记录不重复展示'),
    kpi('历史已结算收益', `${base.filter(row => row.status === 'simulated_closed').length}条`, '旧协议逐股测算，不代表当前协议账户收益'),
    kpi('触发规则提示', `${base.filter(row => falconRuleLabels(row).length).length}条`, '仅统计提示，股票仍在同一张表'),
    kpi('历史假设收益', `${base.filter(row => row.hypothetical && finiteNumber(row.net_return)).length}条`, '沿用旧归档假设买卖，单独标记'),
  ].join('');
  const selectedDay = date && days[0];
  h('day-note').textContent = date
    ? !selectedDay ? '所选日期不在当前年份及历史交易日范围内。'
      : selectedDay.source === 'production'
        ? `${dayText(date)} · ${falconDailyConclusion(selectedDay).join('：')} · ${
          selectedDay.recommendation_count || 0}只正式推荐 · ${selectedDay.protocol_revision}`
      : `${dayText(date)} · ${selectedDay.allow_new_buy ? '允许热榜新买入' : '暂停热榜新买入'} · ${
        hotHistoryGateText(selectedDay)} · ${selectedDay.coverage_status === 'verified'
          ? `选股证据可复核，原策略入选 ${selectedDay.selected}只`
          : '选股证据不足，不能判定无候选'}`
    : '全部选股与观察候选统一按日期倒序展示，触发的规则附在股票旁。同日以签名生产结论覆盖旧代理记录；历史假设买卖明确标记，不代表实际成交或当前协议收益。所有时间均为北京时间。';
  h('table').innerHTML = `<colgroup>${['10%', '8%', '11%', '12%', '10%', '8%', '10%', '22%', '9%'].map(width => `<col style="width:${width}">`).join('')}</colgroup><thead><tr>
    <th>选股日期</th><th>股票</th><th title="触发规则、推荐理由和风险证据">触发规则 / 理由</th><th>来源 / 状态</th><th>高开 / 热榜</th>
    <th class="hot-history-auction-amount">竞价金额</th><th>门控 / 等级</th><th>参考价 / 独立模拟买卖</th><th>逐股净收益</th>
    </tr></thead><tbody>${rows.length ? rows.map(row => row.source === 'production'
      ? productionFalconCells(row) : `<tr class="${row.abnormal_risk?.serious_warning || row.peak_risk?.warning || row.peer_risk?.warning || row.explosion_risk?.warning ? 'hot-history-risk-warning' : ''}">
      <td>${escapeHtml(dayText(row.day))}<small>${escapeHtml(row.signal_time)}</small></td>
      <td><strong>${escapeHtml(row.name)}</strong><small>${escapeHtml(row.code)} · ${escapeHtml(row.tier)} #${row.selection_order}</small></td>
      <td class="hot-history-risk-cell">${falconRuleCell(row)}${hotHistoryRiskCell(row.abnormal_risk)}${hotHistoryPeakCell(row.peak_risk)}${hotHistoryPeerCell(row.peer_risk)}${hotHistoryExplosionCell(row.explosion_risk)}</td>
      <td><span class="audit-badge">${escapeHtml(hotHistoryLabels[row.status] || row.status)}</span>
        <small>历史研究 · ${escapeHtml(row.protocol_revision)}</small></td>
      <td>${signedPct(row.gap)}<small>前日 #${row.hot_rank} / 前2日 #${row.previous_hot_rank}</small></td>
      <td class="hot-history-auction-amount">${compactCny(row.auction_amount)}</td>
      <td><details><summary>市场依据 · ${finiteNumber(row.gate.previous_amount_trillion) ? Number(row.gate.previous_amount_trillion).toFixed(3) + '万亿' : '--'}</summary>
        <small>依据 ${escapeHtml(dayText(row.gate.measurement_day))}</small><small>${escapeHtml(hotHistoryGateText(row.gate))}</small></details></td>
      <td>${row.buy_time ? `${escapeHtml(dayText(row.day))} ${row.buy_time} · ¥${Number(row.buy_price).toFixed(2)}<small>${row.hypothetical ? '历史假设买入（忽略市场过滤）' : '逐信号独立测算'}</small>` : '未记录模拟买卖'}
        <small>${row.sell_day ? `${escapeHtml(dayText(row.sell_day))} ${row.sell_time} · ¥${Number(row.sell_price).toFixed(2)}` : row.status === 'simulated_open' ? '截至历史末日待退出结算' : '--'}</small></td>
      <td class="${tone(row.net_return)}">${signedPct(row.net_return)}${row.hypothetical ? '<small>历史假设收益</small>' : ''}${row.status === 'simulated_open' && finiteNumber(row.unrealized_return) ? `<small>浮动 ${signedPct(row.unrealized_return)}</small>` : ''}</td>
    </tr>`).join('') : '<tr><td colspan="9" class="review-empty">当前筛选无入选记录；请结合逐日覆盖检查，证据不足日不能判为无候选。</td></tr>'}</tbody>`;
  $('#hot-history-coverage-table').innerHTML = `<thead><tr><th>交易日</th><th>门槛 / 结论</th><th>前日成交额</th><th>3日均额</th><th>沪 / 深60日线</th><th>入选 / 推荐</th><th>来源证据</th></tr></thead><tbody>${[...days].reverse().map(row => row.source === 'production' ? `<tr>
    <td>${escapeHtml(dayText(row.day))}</td><td>${escapeHtml(falconDailyConclusion(row)[0])}</td>
    <td colspan="3">${escapeHtml(falconDailyConclusion(row)[1])}</td>
    <td>${row.recommendation_count || 0}只正式推荐</td>
    <td>签名生产记录<small>${escapeHtml(row.protocol_revision)}</small></td>
    </tr>` : `<tr>
    <td>${escapeHtml(dayText(row.day))}<small>依据 ${escapeHtml(dayText(row.measurement_day))}</small></td>
    <td>${row.allow_new_buy ? '放行' : '暂停'}</td><td>${finiteNumber(row.previous_amount_trillion) ? Number(row.previous_amount_trillion).toFixed(3) + '万亿' : '--'}</td>
    <td>${finiteNumber(row.average3_trillion) ? Number(row.average3_trillion).toFixed(3) + '万亿' : '--'}</td>
    <td>${row.sh_above_ma60 ? '线上' : '线下'} / ${row.sz_above_ma60 ? '线上' : '线下'}</td>
    <td>${row.coverage_status === 'verified' ? row.selected + '只' : '无法完整判定'}</td>
    <td>${row.coverage_status === 'verified' ? '可复核（日榜代理）' : `<details><summary>证据不足</summary><small>${escapeHtml(row.coverage_issues)}</small></details>`}</td>
    </tr>`).join('')}</tbody>`;
}

async function loadHotHistory() {
  try {
    const response = await fetch(`falcon_hot_history.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const payload = await response.json();
    if (payload.schema !== 'awakening-falcon-unified-history-v1'
      || typeof payload.protocol_revision !== 'string'
      || !Array.isArray(payload.rows) || !Array.isArray(payload.days)) throw new Error('历史数据版本不匹配');
    HOT_HISTORY = payload;
    $('#hot-history-risk-notice').textContent = '风险规则仅作提示，不影响入选；板块未计算。';
    renderHotHistory();
  } catch (error) {
    HOT_HISTORY = null;
    renderHotHistory();
    $('#hot-history-notice').textContent += ` 原因：${error.message}`;
  }
}

function setActiveView(button) {
  const viewName = button.dataset.view;
  document.body.dataset.view = viewName;
  document.querySelectorAll('.view-tabs [data-view]').forEach((item) =>
    item.classList.toggle('active', item === button));
  document.querySelectorAll('.view').forEach((view) =>
    view.classList.toggle('active', view.id === `view-${viewName}`));
  $('#strategy-state').textContent = `${DATA?.system_profile?.strategy === 'falcon' ? '猎鹰' : '擒龙'} · 生产审计`;
  $('#strategy-state').className = 'status ready';
  if (viewName === 'hot-rank') {
    requestAnimationFrame(() => HOT_RANK_CHART?.resize());
  }
  loadLive();
}

function bind() {
  $('#falcon-performance-scope').addEventListener('change', renderHotHistory);
  ['#hot-history-year', '#hot-history-date', '#hot-history-result', '#hot-history-risk'].forEach(selector =>
    $(selector).addEventListener('change', renderHotHistory));
  $('#hot-history-search').addEventListener('input', renderHotHistory);
  $('#hot-history-reset').addEventListener('click', () => {
    $('#hot-history-year').value = 'all';
    $('#hot-history-date').value = '';
    $('#hot-history-result').value = 'all';
    $('#hot-history-search').value = '';
    $('#hot-history-risk').value = 'all';
    renderHotHistory();
  });
  document.querySelectorAll('.view-tabs [data-view]').forEach((button) => {
    button.addEventListener('click', () => setActiveView(button));
  });
  ['#candidate-year', '#candidate-status', '#candidate-result'].forEach((selector) =>
    $(selector).addEventListener('change', renderCandidates));
  $('#candidate-search').addEventListener('input', renderCandidates);
  $('#review-date').addEventListener('change', () => {
    REVIEW_TOUCHED = true;
    renderDailyReview();
  });
  $('#review-prev').addEventListener('click', () => {
    REVIEW_TOUCHED = true;
    moveReviewDate(-1);
  });
  $('#review-next').addEventListener('click', () => {
    REVIEW_TOUCHED = true;
    moveReviewDate(1);
  });
  $('#hot-rank-date').addEventListener('change', renderHotRank);
  $('#hot-rank-prev').addEventListener(
    'click', () => moveHotRankDate(-1));
  $('#hot-rank-next').addEventListener(
    'click', () => moveHotRankDate(1));
  $('#hot-rank-search').addEventListener('input', renderHotRank);
  $('#stock-daily-tab').addEventListener(
    'click', () => setMarketView('daily'));
  $('#stock-minute-tab').addEventListener(
    'click', () => setMarketView('minute'));
  $('#stock-dialog-close').addEventListener(
    'click', () => $('#stock-dialog').close());
  $('#stock-dialog').addEventListener('close', () => {
    MARKET_STATE = null;
    MARKET_CHART?.clear();
    $('#stock-minute-nav').hidden = true;
    $('#stock-limit-band').hidden = true;
  });
  $('#stock-minute-prev').addEventListener(
    'click', () => moveMinuteDate(-1));
  $('#stock-minute-next').addEventListener(
    'click', () => moveMinuteDate(1));
  $('#stock-minute-date').addEventListener(
    'change', event => openMarketDate(event.target.value));
  $('#refresh').addEventListener('click', () => location.reload());
  if (LOCAL_CONTROL_MODE) {
    $('#repair-data').addEventListener('click', repairMissingData);
    $('#manual-buy-form').addEventListener('submit', submitManualTrade);
    $('#manual-sell-form').addEventListener('submit', submitManualTrade);
  }
  window.addEventListener('resize', () => {
    MARKET_CHART?.resize();
    HOT_RANK_CHART?.resize();
  });
}

async function start() {
  try {
    $('#local-controls').hidden = !LOCAL_CONTROL_MODE;
    const response = await fetch(`data.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    DATA = await response.json();
    if (DATA.schema !== 'awakening-active-strategy-dashboard-v1') {
      throw new Error('数据版本不匹配');
    }
    if (
      DATA.production_strategy_review?.schema
      !== 'awakening-production-strategy-review-v1'
    ) {
      throw new Error('双策略复盘数据不可用');
    }
    if (DATA.system_profile?.strategy === 'falcon' && (
      DATA.falcon_policy_history?.schema
      !== 'awakening-falcon-final-policy-history-v1'
      || DATA.falcon_policy_history?.protocol_revision
      !== DATA.falcon_protocol_revision
    )) {
      throw new Error('猎鹰最终协议历史数据不可用');
    }
    if (
      DATA.ths_hot_rank_history?.schema
      !== 'awakening-ths-hot-rank-dashboard-v1'
    ) {
      throw new Error('同花顺热榜数据不可用');
    }
    $('#strategy-state').textContent = `${DATA.system_profile?.strategy === 'falcon' ? '猎鹰' : '擒龙'} · 生产审计`;
    $('#strategy-state').className = 'status ready';
    $('#generated-at').textContent = dateTime(DATA.generated_at);
    if (DATA.system_profile?.strategy === 'qinlong') renderCandidates();
    if (DATA.system_profile?.strategy === 'falcon') {
      renderCoreResearch();
    }
    refreshReviewDates(Boolean(LIVE_DATA));
    initHotRank();
    bind();
    if (DATA.system_profile?.strategy === 'falcon') loadHotHistory();
    if (location.hash === '#falcon-history') {
      setActiveView($('.view-tabs [data-view="core-research"]'));
    }
    if (location.hash === '#falcon-blocked') {
      setActiveView($('.view-tabs [data-view="core-research"]'));
    }
    if (LOCAL_CONTROL_MODE && DATA.system_profile?.strategy === 'qinlong') {
      loadOperations();
      loadMaintenance();
      loadPaperState();
      document.addEventListener('visibilitychange', () => {
        if (document.hidden) {
          clearTimeout(operationsTimer);
          clearTimeout(paperTimer);
        } else {
          loadOperations();
          loadPaperState();
        }
      });
    }
  } catch (error) {
    $('#strategy-state').textContent = `读取失败：${error.message}`;
    $('#strategy-state').className = 'status error';
  }
}

/* ===== 今日实时候选（独立 live_v555.json，非权威，禁止自动下单） ===== */
const LIVE_STATUS = {
  stale_release_waiting_next_signal: {
    label: '版本已更新 · 等待新信号',
    cls: 'flat',
  },
  shadow_candidates_ready: { label: '实时影子 · 待盘后复核', cls: '' },
  market_gate_blocked: { label: '市场门未通过 · 今日空仓', cls: 'flat' },
  shadow_abstain: { label: '09:36确认后无候选 · 今日空仓', cls: 'flat' },
  verified_match: { label: 'SuperMind 权威复核一致', cls: 'verified' },
  verified_mismatch: { label: '权威复核不一致 · 以复核为准', cls: 'mismatch' },
  verified_shadow_missing: { label: '影子信号缺失 · 见权威复核', cls: 'mismatch' },
};
let liveTimer = null;
let liveInFlight = false;

const liveDayText = (value) => {
  const digits = String(value || '');
  return digits.length === 8
    ? `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`
    : digits;
};
const liveWan = (value) => (Number.isFinite(Number(value))
  ? `${(Number(value) / 1e4).toFixed(1)}万` : '--');

function renderLive(payload) {
  const banner = $('#live-banner');
  if (!payload || ![
    'awakening-v555-live-candidates-v1',
    'awakening-v555-live-candidates-v2',
  ].includes(payload.schema)) {
    banner.hidden = true;
    return;
  }
  LIVE_DATA = payload;
  banner.hidden = false;
  const meta = LIVE_STATUS[payload.status]
    || { label: payload.shadow_status || payload.status, cls: 'flat' };
  $('#live-heading').textContent = `实时候选 · ${liveDayText(payload.date)}`;
  const chip = $('#live-status');
  chip.textContent = meta.label;
  chip.className = `live-chip ${meta.cls}`.trim();
  $('#live-dot').className = `live-dot ${meta.cls}`.trim();

  if (payload.status === 'stale_release_waiting_next_signal') {
    $('#live-account').innerHTML = '<strong>当前活动版本尚未产生实时信号</strong>'
      + '<span>账户状态请以账户页为准；此处不会沿用上一版本数据。</span>';
    $('#live-exits').hidden = true;
    $('#live-exits').innerHTML = '';
    $('#live-final').className = 'live-final cash';
    $('#live-final').innerHTML = '<strong>买入建议</strong><span>等待新信号</span>'
      + '<small>旧版本候选已隔离</small>';
    $('#live-cards').innerHTML = '<div class="live-empty">当前版本暂无候选</div>';
    $('#live-pool-count').textContent = '0只';
    $('#live-pool').innerHTML = '<div class="live-pool-empty">等待当前版本首次评估</div>';
    $('#live-market').textContent = '';
    $('#live-notice').textContent = payload.notice || '';
    $('#live-updated').textContent = payload.published_at
      ? `版本切换 ${dateTime(payload.published_at)}` : '';
    return;
  }

  const account = payload.strategy_account || {};
  const positions = account.positions || [];
  const paper = account.summary || {};
  const pendingOrders = account.pending_orders
    || (account.orders || []).filter((row) => row.status === 'pending');
  const paperProfit = Number(paper.total_profit || 0);
  const accountBox = $('#live-account');
  accountBox.innerHTML = `
    <strong>模拟盘·自动 V555｜持仓 ${positions.length}/${
      account.maximum_positions ?? 2}</strong>
    <span>${positions.length
      ? positions.map((row) => `${
        escapeHtml(row.code)} ${escapeHtml(row.name || '')} · 成本 ¥${
        Number(row.entry_price).toFixed(2)} × ${
        Number(row.quantity || 0)}`).join('｜')
      : '当前无持仓'}｜总资产 ¥${
        Number(paper.equity || account.initial_capital || 0).toFixed(2)
      }｜<b class="${tone(paperProfit)}">盈亏 ${
        paperProfit >= 0 ? '+' : ''}${paperProfit.toFixed(2)}（${
        pct(Number(paper.total_return || 0))}）</b>${
        pendingOrders.length
          ? `｜待确认 ${pendingOrders.length} 笔：${
            pendingOrders.map((row) => `${
              row.side === 'sell' ? '卖' : '买'} ${
              escapeHtml(row.code)} [${escapeHtml(row.order_id)}]`
            ).join('；')}`
          : ''}</span>`;

  const exitReasonText = {
    weakness: '09:35较昨收≤-1.5%',
    trailing: '较最高价回撤≥7%',
    trend_break: '跌破MA5且个股/市场同步走弱',
  };
  const sellStateText = {
    sellable_after_0935: '可卖',
    sealed_at_limit_down: '跌停无买盘·继续挂起',
    no_bid_liquidity: '无买一·继续挂起',
    bid_depth_below_one_lot: '买一不足一手·继续挂起',
    suspended: '停牌·继续挂起',
    quote_missing: '报价缺失·继续挂起',
    waiting_closing_auction: '等待14:57收盘集合竞价',
    closing_auction_sellable: '收盘集合竞价可卖',
  };
  const exitRows = payload.exit_queue || [];
  const exitsBox = $('#live-exits');
  exitsBox.hidden = !exitRows.length;
  exitsBox.innerHTML = exitRows.map((row) => {
    const check = row.sellability || {};
    const reasons = (row.reasons || [])
      .map((reason) => exitReasonText[reason] || reason).join('、');
    const state = check.sellable
      ? `可卖 @ ¥${Number(check.exit_price).toFixed(2)}`
      : (sellStateText[check.reason] || '待09:36后检查买盘');
    return `<article class="live-exit ${check.sellable ? 'sellable' : 'pending'}">
      <strong>卖出 ${escapeHtml(row.code)} ${escapeHtml(row.name || '')}</strong>
      <span>${escapeHtml(reasons)}</span>
      <small>${escapeHtml(state)} · T+1</small>
    </article>`;
  }).join('');

  const final = payload.final_recommendation || {};
  const entryRows = payload.entry_recommendations || [];
  const finalCandidate = final.candidate || {};
  const finalBox = $('#live-final');
  if (final.status === 'recommended') {
    finalBox.className = 'live-final recommended';
    finalBox.innerHTML = `<strong>买入建议${entryRows.length > 1
      ? `（${entryRows.length}只）` : ''}</strong><span>${
      escapeHtml(finalCandidate.code || '')} ${
      escapeHtml(finalCandidate.name || '')}</span><small>${
      '擒龙 V555 候选'
    } · ${Number(finalCandidate.queue_rank) > 1
      ? `前${Number(finalCandidate.queue_rank) - 1}只不可买后顺延`
      : '队列首选'} · 09:37可买性确认</small>`;
  } else if (final.status === 'pending_buyability') {
    finalBox.className = 'live-final pending';
    finalBox.innerHTML = `<strong>首选待检查</strong><span>${
      escapeHtml(finalCandidate.code || '')} ${
      escapeHtml(finalCandidate.name || '')}</span>`
      + '<small>09:36已入队，等待09:37可买性确认</small>';
  } else {
    finalBox.className = 'live-final cash';
    finalBox.innerHTML = '<strong>买入建议</strong><span>不新增</span>'
      + `<small>${positions.length
        >= (account.maximum_positions ?? 2)
        ? '两个持仓槽位均已占用' : '候选未通过完整门控'}</small>`;
  }
  const selectedV555 = payload.selected || [];
  const v555Candidates = selectedV555.length
    ? selectedV555.map((row) => ({
    ...row, candidate_source: 'v555',
    })) : [{
      candidate_source: 'v555',
      rank: 1,
      unavailable: true,
      unavailable_reason: payload.market?.gate_passed
        ? '09:36确认后无候选' : '市场门未通过',
    }];
  const candidates = v555Candidates;
  const cards = $('#live-cards');
  if (candidates.length) {
    cards.innerHTML = candidates.map((row) => {
      if (row.unavailable) {
        return `<article class="live-card unavailable">
          <div class="live-card-top">
            <span class="live-rank">擒龙 V555 候选</span>
          </div>
          <div class="live-unavailable">本路暂无候选</div>
          <div class="live-gate">${escapeHtml(row.unavailable_reason)}</div>
        </article>`;
      }
      const chosen = final.status === 'recommended'
        && String(finalCandidate.code) === String(row.code)
        && final.source === 'v555_continuation';
      const sourceLabel = `擒龙 V555 #${row.rank}`;
      return `
      <article class="live-card ${chosen ? 'chosen' : ''}">
        <div class="live-card-top">
          <span class="live-rank">${sourceLabel}</span>
          <span class="live-code">${escapeHtml(row.code)}</span>
          <span class="live-name">${escapeHtml(row.name || '')}</span>
          ${chosen ? '<span class="live-choice">推荐</span>' : ''}
        </div>
        <div class="live-card-grid">
          <div class="live-metric"><span>09:35 涨幅</span>
            <strong class="${tone(row.signal_return)}">${signedPct(row.signal_return)}</strong></div>
          <div class="live-metric"><span>09:36 确认</span>
            <strong class="${tone(row.confirmation_return)}">${signedPct(row.confirmation_return)}</strong></div>
          <div class="live-metric"><span>参考买入价</span>
            <strong class="live-flat">${finiteNumber(row.indicative_price)
              ? `¥${Number(row.indicative_price).toFixed(2)}` : '--'}</strong></div>
          <div class="live-metric"><span>09:36 区间位置</span>
            <strong class="live-flat">${finiteNumber(row.confirmation_range_position)
              ? Number(row.confirmation_range_position).toFixed(2) : '--'}</strong></div>
          <div class="live-metric"><span>09:36 分钟成交额</span>
            <strong class="live-flat">${liveWan(row.indicative_amount936)}</strong></div>
          <div class="live-metric"><span>报价时间</span>
            <strong class="live-flat" style="font-size:12px">${
              escapeHtml((row.quote_at_0936 || '').replace('T', ' ').slice(0, 16))}</strong></div>
        </div>
      </article>`;
    }).join('');
  } else {
    cards.innerHTML = '<div class="live-empty">今日无候选，建议空仓</div>';
  }

  const reasonText = {
    buyable_at_0937: '可买',
    sealed_at_limit: '封死涨停',
    no_ask_liquidity: '无卖一流动性',
    suspended: '停牌',
    quote_missing: '报价缺失',
    quote_time_invalid: '报价时间异常',
    quote_date_mismatch: '非当日报价',
    quote_before_0937: '报价早于09:37',
    invalid_price: '价格异常',
    ask_above_limit: '卖一超过涨停价',
  };
  const queueRows = payload.recommendation_queue || [];
  const queueMap = new Map(queueRows.map((row) => [
    `${row.mode_id}:${row.code}`, row,
  ]));
  const pool = (payload.match_pool || []).filter(
    row => row.mode_id === 'v555_continuation',
  );
  $('#live-pool-count').textContent = `${pool.length}只`;
  $('#live-pool').innerHTML = pool.length
    ? pool.map((row) => {
      const queued = queueMap.get(`${row.mode_id}:${row.code}`);
      const check = queued?.buyability;
      let state = '模式匹配 · 观察';
      let cls = 'observe';
      if (queued) {
        state = `推荐队列 #${queued.queue_rank} · ${
          check ? (reasonText[check.reason] || check.reason) : '待09:37检查'
        }`;
        cls = check?.buyable ? 'buyable' : (check ? 'blocked' : 'pending');
      }
      return `<div class="live-pool-row">
        <span class="live-pool-code">${escapeHtml(row.code)}</span>
        <span class="live-pool-name">${escapeHtml(row.name || '')}</span>
        <span class="live-pool-mode">${escapeHtml(row.mode_label || '')}</span>
        <span class="live-pool-state ${cls}">${escapeHtml(state)}</span>
      </div>`;
    }).join('')
    : '<div class="live-pool-empty">当前没有符合模式的股票</div>';

  const market = payload.market || {};
  $('#live-market').textContent = market.valid_count == null ? ''
    : `市场均涨 ${signedPct(market.mean_return)} · 强势比 ${pct(market.strong_ratio)}`
      + `（${market.strong_count}/${market.valid_count}）`
      + ` · 初选 ${payload.stages?.before_confirmation ?? '--'}`
      + ` → 确认 ${payload.stages?.confirmed ?? '--'}`
      + (payload.verification
        ? ` · 权威候选：${((payload.verification.authoritative_codes || []).join('、') || '无')}`
        : '');
  $('#live-notice').textContent = payload.notice || '';
  const stamp = payload.published_at || payload.generated_at;
  $('#live-updated').textContent = stamp
    ? `信号 ${dateTime(payload.generated_at)} · 发布 ${dateTime(stamp)}` : '';
  if (DATA) refreshReviewDates(!REVIEW_TOUCHED);
}

async function loadLive() {
  if (DATA?.system_profile?.strategy !== 'qinlong') return;
  clearTimeout(liveTimer);
  if (liveInFlight) {
    scheduleLive();
    return;
  }
  liveInFlight = true;
  try {
    const response = await fetch(`live_v555.json?t=${Date.now()}`, { cache: 'no-store' });
    if (response.ok) renderLive(await response.json());
  } catch {
    // 实时区块永不阻断主看板；保留上次内容等待下一轮。
  } finally {
    liveInFlight = false;
    scheduleLive();
  }
}

function liveIntervalMs() {
  const now = new Date();
  const weekday = now.getDay() >= 1 && now.getDay() <= 5;
  const mins = now.getHours() * 60 + now.getMinutes();
  const inWindow = mins >= 9 * 60 + 15 && mins <= 15 * 60 + 10;
  return weekday && inWindow ? 30000 : 300000;
}
function scheduleLive() {
  clearTimeout(liveTimer);
  liveTimer = setTimeout(loadLive, liveIntervalMs());
}
function initLive() {
  loadLive();
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) loadLive();
  });
}

start().then(() => {
  if (DATA?.system_profile?.strategy === 'qinlong') initLive();
});
