"use strict";
let system = null;
let active = location.hash === "#review" ? "review" : "overview";
let review = null;
let reviewError = "";
let reviewScope = "shared", reviewYear = "all", reviewDay = "all", reviewStrategy = "all";
let reviewFrom = "", reviewThrough = "", reviewSearch = "";
let reviewPage = 0;
const $ = id => document.getElementById(id);
const esc = value => String(value ?? "—").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const money = value => typeof value === "number" && Number.isFinite(value) ? value.toLocaleString("zh-CN",{minimumFractionDigits:2,maximumFractionDigits:2}) : "不可用";
const pct = value => typeof value === "number" && Number.isFinite(value) ? `${(value*100).toFixed(2)}%` : "—";
const gain = (value, format=pct) => {
  const valid = typeof value === "number" && Number.isFinite(value);
  const tone = !valid || value===0 ? "neutral" : value>0 ? "positive" : "negative";
  return `<span class="return-value ${tone}">${valid && value>0?"+":""}${format(value)}</span>`;
};
const time = value => value ? String(value).replace("T"," ").replace(/\+\d\d:\d\d$/,"").slice(0,19) : "—";
const evidenceText = {verified:"签名已核验",local_unsigned:"本机账本 / 未签名",missing:"证据缺失",invalid:"证据无效"};
const statusText = {
  selected:"正常完成 · 有选股",completed_no_pick:"正常完成 · 无选股",
  error:"运行异常",not_run:"未确认运行",pending:"等待本时段完成",
  non_trading_day:"休市，未安排盘中评估",manual_observation:"逐狼人工观察",
  preopen_market_regime_blocked:"市场门禁阻断",preopen_market_data_unavailable:"市场数据不可用",
  preopen_buy_recommended:"竞价正式推荐",preopen_candidates_hard_blocked:"候选未通过硬门禁",
  waiting_final_auction_candidates:"等待最终竞价",risk_off_waiting:"市场风控等待",
  no_opportunity:"本时段无机会",opportunity:"发现机会",market_gate_blocked:"市场门禁阻断",
  sector_evidence_invalid:"板块证据无效，兜底暂停",no_upstream_pick:"上游无信号，可人工观察",
  hot_rank_has_pick:"寻蛟已有信号",sector_has_pick_before_1430:"猎鹰已有信号",
  degraded_no_trade:"数据降级，停止开仓",flow_unavailable_waiting:"资金数据待就绪"
};
function badge(row) {
  const e = row.evidence || {};
  const good = row.formal_signal;
  const warn = e.status === "missing" || e.status === "invalid";
  const abnormal = ["error","not_run"].includes(row.run_status);
  return `<span class="tag ${good?"good":warn||abnormal?"warn":""}">${esc(statusText[row.run_status] || (good?"正式信号":warn?evidenceText[e.status]:row.id==="zhulang"?"人工观察":statusText[row.status] || row.status || "等待证据"))}</span>`;
}
function fundsOverview() {
  const accounts = Object.values(system.accounts || {});
  const complete = accounts.length > 0 && accounts.every(a => typeof a.equity === "number" && Number.isFinite(a.equity));
  const equity = complete ? accounts.reduce((total,a)=>total+a.equity,0) : null;
  const positions = Object.values(system.strategies).flatMap(row=>row.trades || []).filter(t=>t.status==="open");
  return `<div class="card"><h2>资金概况</h2>
    <div class="balances"><div><small>生产模拟权益合计 / 元</small><strong>${money(equity)}</strong></div><div><small>持仓笔数</small><strong>${complete?positions.length:"不可用"}</strong></div></div>
    <p>四策略统一运行，交易记录按策略归属留存。可用于买入的资金以执行时核验为准；历史收益请查看历史复盘。</p>
    ${!complete?`<p>部分账本数据不可用，暂不展示完整汇总。</p>`:""}</div>`;
}
function overview() {
  return `<div class="notice ${system.runtime?.status==="running"?"":"warn"}">四合一总服务：${system.runtime?.status==="running"?"运行中":"心跳未确认"} · 四策略统一运行 · 选股后继续评估</div><div class="grid">${Object.values(system.strategies).map(row=>`<article class="card"><h2>${esc(row.name)}</h2>${badge(row)}
    <div class="meta">${esc(row.window)}</div><div class="meta">${esc(row.evidence.trade_date || "暂无交易日")} · ${esc(evidenceText[row.evidence.status])}</div>
    <button class="action" data-open="${esc(row.id)}">查看推荐与交易 →</button></article>`).join("")}</div>
    <h2 class="section-title">资金与持仓</h2>${fundsOverview()}`;
}
function table(headers, rows, empty) {
  return `<div class="table-wrap">${rows.length?`<table><thead><tr>${headers.map(h=>`<th>${h}</th>`).join("")}</tr></thead><tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${c}</td>`).join("")}</tr>`).join("")}</tbody></table>`:`<div class="empty">${empty}</div>`}</div>`;
}
function detail(id) {
  const row = system.strategies[id], e = row.evidence;
  const recommended = row.recommendations || [];
  const candidates = recommended.map(c=>[esc(c.name),esc(c.code),esc(time(c.pushed_at)),
    c.buy_point_return==null?"待确认":`${gain(c.buy_point_return)}<br><span class="meta">${esc(time(c.buy_point_at))} · 分钟核验</span>`,
    `${gain(c.buy_after_return)}<br><span class="meta">${esc(c.return_label)}</span>`,
    `${esc(c.status)}${(c.risk_labels||[]).length?`<div class="selection-risk-warning">${c.risk_labels.map(esc).join("<br>")}</div>`:""}`]);
  const trades = [...row.trades].reverse().map(t=>[esc(t.name || "名称待确认"),esc(t.code),esc(t.status==="closed"?"已平仓":t.status==="open"?"持仓":t.status),esc(time(t.entry_at)),money(t.entry_price),esc(t.quantity),esc(time(t.exit_at)),gain(t.net_profit,money)]);
  return `<div class="card detail-top"><div><h2>${esc(row.name)}策略</h2><span class="meta">${esc(row.window)} · ${row.mode==="manual_observation"?"人工判断":"模拟执行"}</span></div><div>${badge(row)}<p class="meta">${esc(evidenceText[e.status])}<br>${esc(e.trade_date || "暂无证据")} · ${esc(time(e.as_of))}</p></div></div>
    ${e.reason?`<div class="notice warn">证据状态：${esc(e.reason)}</div>`:""}
    ${id==="zhulang"?`<div class="notice ${row.gate_allowed?"":"warn"}">${row.gate_allowed?"上游无正式信号，以下形态仅供人工观察。":"兜底门禁未通过，候选清单不开放。"} ${esc(statusText[row.status] || row.status || "")}</div>`:""}
    ${(row.run_receipts||[]).length?`<h3 class="section-title">本日运行回执</h3>${table(["时段","评估结果","说明"],row.run_receipts.map(r=>[esc(r.slot),esc(statusText[r.status]||r.status),esc(r.reason)]),"等待回执")}`:""}
    <h3 class="section-title">推荐清单 <small class="meta">(${recommended.length}) · ${esc(row.recommendation_day)}${system.trading_today?" · 当日实际推送":" · 最近交易日实际推送"}</small></h3>
    <p class="meta">${id==="xunjiao"?"寻蛟全量推送，观察或买入由您判断；具体风险显示在状态下方。":"仅展示已成功推送的买点；未出现买点的观察池不展示。"} 买点涨跌幅须在推送后盘中触及；未实际买入的收益标注独立回放，浮动收益不代表已卖出。</p>
    ${table(["名称","代码","推送时间","当天买点涨跌幅","买入后收益","状态"],candidates,"本交易日暂无符合条件的实际推送")}
    <h3 class="section-title">交易记录 <small class="meta">(${row.trades.length})</small></h3>
    ${table(["名称","代码","状态","买入时间","买入价","股数","卖出时间","净利润 / 元"],trades,id==="zhulang"?"逐狼仅供人工观察，不自动产生交易":"暂无归属于此策略的交易")}
    <p class="meta">${e.freshness==="historical"?"历史记录，不能作为当前交易日信号。":"证据按北京时间校验。"}</p>`;
}
const inheritanceText = {
  included:"计入资金链",exit_unconfirmed:"持仓 / 收益待确认",
  entry_unconfirmed:"成交证据待确认",capital_occupied:"资金占用，顺位跳过",
  inherited_holding:"继承原持仓",duplicate_signal:"同股同刻去重",observation:"观察候选",reference_skipped:"原账本未成交",
  marked_open:"期末持仓 · 收盘估值",risk_blocked:"风险硬拦截",same_stock_held:"同股持仓，不重复投入",
  insufficient_cash:"可用资金不足",slots_occupied:"槽位已占用",higher_priority_selection:"高优先级策略已有选股",
  limit_up_unconfirmed:"涨停成交未确认",st_blocked:"ST门禁拦截"
};
const productionStatus = row => row.buy_at
  ? row.sell_at ? "生产模拟 · 已平仓" : "生产模拟 · 持仓"
  : row.formal_signal ? "正式选股 · 未成交" : "生产观察候选";
const reviewOptions = (values, selected) => values.map(([v,label])=>`<option value="${esc(v)}" ${v===selected?"selected":""}>${esc(label)}</option>`).join("");
function selectionReturnCell(r) {
  const result = r.strategy_return;
  if (!result) return gain(r.net_return);
  return `${gain(result.net_return)}<br><span class="meta">${esc(result.label)}${result.estimated?" · 估算":""}</span>${result.net_return==null&&result.reason?`<br><span class="meta">${esc(result.reason)}</span>`:""}`;
}
function selectionRiskCell(r) {
  if (r.strategy_id!=="xunjiao") return "";
  const risk = r.risk_display;
  if (!risk) return "";
  const labels = (risk.labels || []).filter(label =>
    !["风险资料未完整核验","风险资料待核验","监管风险资料待核验"].includes(label));
  return labels.length?`<div class="selection-risk-warning">${labels.map(label=>esc(label)).join("<br>")}</div>`:"";
}
function selectionReturnSummary(rows) {
  return `<div class="accounts selection-return-summary">${["xunjiao","falcon","qinlong"].filter(s=>reviewStrategy==="all"||s===reviewStrategy).map(s=>{
    const selected=rows.filter(r=>r.strategy_id===s);
    const closed=selected.map(r=>r.strategy_return).filter(r=>r?.status==="closed"&&r.net_return!=null);
    const average=closed.length?closed.reduce((sum,r)=>sum+r.net_return,0)/closed.length:null;
    const wins=closed.length?closed.filter(r=>r.net_return>0).length/closed.length:null;
    const name={xunjiao:"寻蛟",falcon:"猎鹰",qinlong:"擒龙"}[s];
    return `<div class="card"><span class="meta">${name} · 已结算个股平均净收益</span><h2>${gain(average)}</h2><p>${selected.length}条选股 · ${closed.length}条已结算 · 胜率${pct(wins)}</p><p class="meta">按当前名单筛选；每只独立计算，不受账户是否买入影响，非账户累计收益。</p></div>`;
  }).join("")}</div>`;
}
function sharedPriorityView() {
  const audit = review.shared_priority;
  if (!audit) return `<div class="notice warn">完整历史复核数据尚未同步，请刷新数据。</div>`;
  const period = audit.periods.all, summary = period.summary;
  const productionRows = (review.rows || []).filter(r =>
    r.record_kind==="production" && r.day>period.through_day);
  const catalogue = review.selection_history;
  const stockRows = catalogue?.rows || [...period.rows, ...productionRows];
  const compact = value => value.replaceAll("-","");
  const from = compact(reviewFrom), through = compact(reviewThrough), search = reviewSearch.trim().toLowerCase();
  const rows = stockRows.filter(r=>(!from || r.day>=from) && (!through || r.day<=through)
    && (reviewStrategy==="all" || r.strategy_id===reviewStrategy)
    && (!search || `${r.name} ${r.code} ${r.strategy_name}`.toLowerCase().includes(search)));
  const pages = Math.max(1,Math.ceil(rows.length/60));
  reviewPage = Math.min(reviewPage,pages-1);
  const shown = rows.slice().sort((a,b)=>b.day.localeCompare(a.day) || (a.signal_at||"").localeCompare(b.signal_at||"")).slice(reviewPage*60,(reviewPage+1)*60);
  const values = summary.curve.map(p=>p.equity), low=Math.min(1,...values), high=Math.max(1,...values);
  const points = values.map((v,i)=>`${20+i*960/Math.max(1,values.length-1)},${150-(v-low)*125/Math.max(.001,high-low)}`).join(" ");
  const baseline = review.baseline;
  const originalReturn = baseline?.final_return;
  return `<div class="card"><h2>历史复盘</h2><p>寻蛟第一 → 猎鹰第二 → 擒龙第三；逐狼14:30兜底，本次不计收益。</p>
    <div class="review-filters">
      <label>记录口径<select id="review-scope">${reviewOptions([["shared","历史回放与最新记录"],["production","生产模拟记录"],["historical","旧历史参考"]],reviewScope)}</select></label>
    </div></div>
    <div class="accounts review-kpis">
      <div class="card"><span class="meta">共享资金累计收益率</span><h2>${gain(summary.final_return)}</h2><p>${esc(period.from_day)}—${esc(period.through_day)} · 历史回放</p></div>
      <div class="card"><span class="meta">最大回撤 · 日终市值</span><h2>${pct(summary.max_drawdown)}</h2><p>包含持仓浮亏，不含盘中回撤</p></div>
      <div class="card"><span class="meta">期末权益 / 元</span><h2>${money(summary.ending_equity)}</h2><p>初始10万元 · ${summary.included_trades}笔买入 · ${summary.open_positions}笔期末持仓</p></div>
    </div>
    <div class="notice">${esc(audit.basis)}${baseline?` 原策略同截止日签名账本收益 ${gain(originalReturn)}，275笔原交易投入与利润已复现；两者执行规则不同。`:""}</div>
    ${(audit.warnings||[]).map(w=>`<div class="notice warn">${esc(w)}</div>`).join("")}
    <div class="card review-curve"><span class="meta">日终市值净值 · 初始1</span>
      <svg viewBox="0 0 1000 180" role="img" aria-label="共享资金日终净值曲线"><polyline points="${points}" fill="none" stroke="#78d8c7" stroke-width="2"/></svg></div>
    <div class="card"><h3>股票筛选</h3><div class="review-filters">
      <label>策略<select id="review-strategy">${reviewOptions([["all","全部策略"],...audit.strategies.map(s=>[s.id,s.name])],reviewStrategy)}</select></label>
      <label>开始日期<input id="review-from" type="date" value="${esc(reviewFrom)}"></label>
      <label>结束日期<input id="review-through" type="date" value="${esc(reviewThrough)}"></label>
      <label>股票搜索<input id="review-search" type="search" placeholder="股票名称或代码" value="${esc(reviewSearch)}"></label>
    </div><p class="meta">${rows.length}条选股记录；${catalogue?`最近300个交易日 ${esc(catalogue.from_day)}—${esc(catalogue.through_day)}，包含正式、观察及未成交候选。`:""}顶部收益固定为2025-09-24至2026-12-15的历史回放，日期和策略筛选仅改变名单。${from && through && from>through?" 开始日期晚于结束日期，请调整。":""}</p>
    ${catalogue?`<p class="meta">${Object.values(catalogue.summary).map(s=>`${esc(s.name)} ${s.rows}条，最新选股${esc(s.latest_selection_day || "待核验")}；${s.complete_days}/300日完整核验`).join(" · ")}</p>
    <div class="notice warn">历史热榜候选采用日榜回放。猎鹰历史缺少完整盘中输入的日期标为未完整核验，不能视作当日无选股。观察候选尚非买入建议。</div>`:""}</div>
    ${catalogue?.return_summary?selectionReturnSummary(rows):""}
    <div class="notice">逐股收益按所属策略独立核算；未成交也计算。策略尚未触发买点时显示选股观察涨跌；未退出显示浮动收益，缺失依据明确标为待核验。</div>
    <div class="selection-history-table">${table(["日期","策略","股票 / 代码","信号时间","策略入场时间 / 价格","策略退出时间 / 价格","策略口径收益","选股观察涨跌","实际交易 / 选股状态"],shown.map(r=>[
      `${esc(r.day)}<br><span class="meta">${r.record_kind==="production"?"生产模拟":"历史回放"}</span>`,`<span class="tag good">${esc(r.strategy_name)}</span>`,`${esc(r.name)}<br><span class="meta">${esc(r.code)}</span>`,
      esc(time(r.signal_at)),r.strategy_return?.buy_at?`${esc(time(r.strategy_return.buy_at))}<br>${money(r.strategy_return.buy_price)}<br><span class="meta">独立策略核算</span>`:r.buy_at?`${esc(time(r.buy_at))}<br>${money(r.buy_price)}`:"未触发 / 待核验",
      r.strategy_return?.sell_at?`${esc(time(r.strategy_return.sell_at))}<br>${money(r.strategy_return.sell_price)}`:r.strategy_return?.status==="open"?"未退出":r.sell_at?`${esc(time(r.sell_at))}<br>${money(r.sell_price)}`:"—",
      selectionReturnCell(r),r.observation_return?`${gain(r.observation_return.net_return)}<br><span class="meta">参考价至收盘 · 非成交收益</span>`:"—",
      `${esc(r.selection_label || (r.record_kind==="production"?productionStatus(r):inheritanceText[r.inheritance_status] || r.inheritance_status || "历史候选"))}${!r.buy_at?"<br><span class=\"meta\">实际未成交</span>":""}${selectionRiskCell(r)}`
    ]),"当前策略和日期范围没有选股记录；证据缺失不能判为无选股")}</div>
    <div class="review-pagination"><button id="review-prev-page" ${reviewPage===0?"disabled":""}>上一页</button><span class="meta">${reviewPage+1} / ${pages}</span><button id="review-next-page" ${reviewPage>=pages-1?"disabled":""}>下一页</button></div>`;
}
function reviewView() {
  if (!review) return `<div class="notice warn">${esc(reviewError || "正在读取验股历史…")}</div>`;
  if (reviewScope==="shared") return sharedPriorityView();
  const period = review.periods[`${reviewScope}:${reviewYear}`];
  const summary = period?.summary || review.summary;
  const rows = (period?.rows || review.rows).filter(r =>
    (reviewDay==="all" || r.day===reviewDay) && (reviewStrategy==="all" || r.strategy_id===reviewStrategy));
  const baseline = review.baseline;
  const years = [...new Set((review.periods[`${reviewScope}:all`]?.rows || review.rows).map(r=>r.day.slice(0,4)))].sort().reverse();
  const days = [...new Set((period?.rows || review.rows).map(r=>r.day))]
    .filter(d=>reviewYear==="all" || d.startsWith(reviewYear)).sort().reverse();
  const options = (values, selected) => values.map(([v,label])=>`<option value="${esc(v)}" ${v===selected?"selected":""}>${esc(label)}</option>`).join("");
  const pages = Math.max(1,Math.ceil(rows.length/60));
  reviewPage = Math.min(reviewPage,pages-1);
  const shown = rows.slice().sort((a,b)=>b.day.localeCompare(a.day) || (a.signal_at||"").localeCompare(b.signal_at||"")).slice(reviewPage*60,(reviewPage+1)*60);
  const curve = summary.curve;
  const values = curve.map(p=>p.equity), low=Math.min(1,...values), high=Math.max(1,...values);
  const points = values.map((v,i)=>`${20+i*960/Math.max(1,values.length-1)},${150-(v-low)*125/Math.max(.001,high-low)}`).join(" ");
  return `<div class="card"><h2>三策略验股历史</h2><p>按日期查看寻蛟、擒龙、猎鹰选股，保留策略来源和顺位继承结果。</p>
    <div class="review-filters">
      <label>记录口径<select id="review-scope">${options([["shared","已复核共享资金历史"],["reference","旧顺位参考"],["all","原历史 + 后续生产记录"],["production","生产模拟记录"],["historical","历史回测"]],reviewScope)}</select></label>
      <label>收益区间<select id="review-year">${options([["all","所选口径完整区间"],...years.map(y=>[y,`${y}年`])],reviewYear)}</select></label>
      <label>查看日期<select id="review-day">${options([["all","全部日期"],...days.map(d=>[d,`${d.slice(0,4)}-${d.slice(4,6)}-${d.slice(6)}`])],reviewDay)}</select></label>
      <label>查看策略<select id="review-strategy">${options([["all","全部策略"],...review.strategies.map(s=>[s.id,s.name])],reviewStrategy)}</select></label>
    </div></div>
    ${baseline?`<div class="notice">原策略比较区间 ${esc(baseline.from_day)}—${esc(baseline.through_day)}；${baseline.included_trades}笔实际交易，含${baseline.formal_trades}笔板块、${baseline.hot_trades}笔热榜。此前截至${esc(baseline.previous_through_day)}收益${gain(baseline.previous_return)}；延长区间新增利润${gain(baseline.extension_profit,money)}元。</div>
      <div class="accounts review-kpis"><div class="card"><span class="meta">原热榜＋板块 · 签名账本收益</span><h2>${gain(baseline.final_return)}</h2><p>逐笔利润与投入已复现 · 期末${money(baseline.ending_equity)}元</p></div><div class="card"><span class="meta">原策略最大回撤 · 原审计口径</span><h2>${pct(baseline.max_drawdown)}</h2><p>统一平仓结算口径 ${pct(baseline.settlement_drawdown)}</p></div></div>
      <div class="notice">原账本包含${baseline.original_overlapping_entries}笔持仓同股追加买入。按本页“同股不重复投入”规则回放，未加擒龙收益为${gain(baseline.without_qinlong_return)}，平仓结算回撤${pct(baseline.without_qinlong_drawdown)}；下方再加入擒龙争用剩余现金。新增策略不会自动叠加收益。</div>`:""}
    <div class="accounts review-kpis">
      <div class="card"><span class="meta">三策略顺位模型收益率 · 所选区间</span><h2>${summary.status==="complete"?gain(summary.final_return):"待确认"}</h2><p>已确认结算收益 ${gain(summary.confirmed_settlement_return)}</p></div>
      <div class="card"><span class="meta">最大回撤 · 平仓结算口径</span><h2>${summary.status==="complete"?pct(summary.max_drawdown):"待确认"}</h2><p>已确认结算回撤 ${pct(summary.confirmed_settlement_drawdown)} · ${summary.unresolved_positions}笔未确认</p></div>
    </div>
    <div class="notice ${summary.status==="complete"?"":"warn"}">${esc(review.basis)}</div>
    ${(review.warnings||[]).map(w=>`<div class="notice warn">${esc(w)}</div>`).join("")}
    <div class="card review-curve"><span class="meta">已确认平仓结算净值 · 初始1 · ${esc(reviewYear==="all"?"全部区间":reviewYear+"年")}</span>
      <svg viewBox="0 0 1000 180" role="img" aria-label="平仓结算净值曲线"><line x1="20" x2="980" y1="150" y2="150" stroke="#293747"/><polyline points="${points}" fill="none" stroke="#78d8c7" stroke-width="2"/></svg>
      <span class="meta">净值范围 ${low.toFixed(4)}—${high.toFixed(4)} · ${summary.included_trades}笔计入；日期和策略筛选仅改变列表，不改变三策略资金链。</span></div>
    <h3 class="section-title">历史个股 · ${rows.length}条</h3>
    ${table(["日期","策略","股票 / 代码","记录性质","信号时间","买入时间 / 价格","卖出时间 / 价格","个股净收益","顺位结果"],
      shown.map(r=>[esc(r.day),`<span class="tag good">${esc(r.strategy_name)}</span>`,`${esc(r.name || r.code)}<br><span class="meta">${esc(r.code)}</span>`,r.record_kind==="production"?"生产模拟":"历史回测",
      esc(time(r.signal_at)),`${esc(time(r.buy_at))}<br>${!r.buy_at?"参考价 ":""}${money(r.buy_price)}`,`${esc(time(r.sell_at))}<br>${money(r.sell_price)}`,gain(r.net_return),
      `${esc(inheritanceText[r.inheritance_status] || r.inheritance_status)}${r.inherited_from?`<br><span class="meta">原策略：${esc(r.inherited_from)}</span>`:""}${r.inheritance_reason?`<br><span class="meta">${esc(r.inheritance_reason)}</span>`:""}${!r.formal_signal?`<br><span class='meta'>${r.reference_filled===false?"历史入选 · 原未成交":"尚非买入建议"}</span>`:""}`]),"当前日期或策略没有历史记录；证据缺失不能判为无选股")}
    <div class="review-pagination"><button id="review-prev-page" ${reviewPage===0?"disabled":""}>上一页</button><span class="meta">${reviewPage+1} / ${pages}</span><button id="review-next-page" ${reviewPage>=pages-1?"disabled":""}>下一页</button></div>`;
}
function render() {
  if (!system) return;
  const filters = active==="review" ? [...document.querySelectorAll(".review-filters")] : [];
  $("content").innerHTML = active==="overview"?overview():active==="review"?reviewView():detail(active);
  for(let i=0;i<filters.length;i++) {
    const filter=filters[i], fresh=document.querySelectorAll(".review-filters")[i];
    if(fresh) {
      for(const select of filter.querySelectorAll("select,input")) {
        const next=fresh.querySelector(`#${select.id}`);
        if(next){if(select.tagName==="SELECT")select.innerHTML=next.innerHTML;select.value=next.value;}
      }
      if(fresh.querySelectorAll("select,input").length===filter.querySelectorAll("select,input").length &&
        [...fresh.querySelectorAll("select,input")].every(next=>filter.querySelector(`#${next.id}`)))fresh.replaceWith(filter);
    }
  }
  document.querySelectorAll("[data-tab]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.tab===active)));
}
async function load() {
  $("refresh").disabled=true;
  try {
    let response, offline=false;
    try {
      response=await fetch("/api/system",{cache:"no-store"});
      if (!response.ok || !(response.headers.get("content-type") || "").includes("application/json")) throw new Error("API unavailable");
      const value=await response.json();
      if (value.schema!=="awakening-four-strategy-system-v1") throw new Error("schema");
      system=value;
    } catch (_) {
      response=await fetch("system.json",{cache:"no-store"});
      if (!response.ok) throw new Error("静态系统数据缺失");
      system=await response.json(); offline=true;
    }
    if(system.schema!=="awakening-four-strategy-system-v1") throw new Error("系统数据格式错误");
    $("session").textContent=`参考交易日 ${system.reference_session} · ${system.trading_today?"交易日":"休市"}`;
    $("updated").textContent=`更新于 ${time(system.generated_at)}`;
    $("notice").textContent=offline?"当前显示导出快照；刷新时间以快照记录为准。":`${system.trading_today?"交易日状态":"休市状态"} · 数据按各自证据时间展示 · 正式信号以风控通过及执行确认为准`;
    $("notice").classList.toggle("warn",offline);
    render();
    try {
      const response = await fetch("review.json",{cache:"no-store"});
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const value = await response.json();
      if (value.schema!=="awakening-three-strategy-review-v1") throw new Error("验股数据格式错误");
      review=value; reviewError="";
    } catch (error) {review=null; reviewError=`验股历史读取失败：${error.message}`;}
    if(active==="review")render();
  } catch (error) {
    $("notice").textContent=`系统数据读取失败：${error.message}`;
    $("notice").classList.add("warn");
  } finally {$("refresh").disabled=false;}
}
document.addEventListener("click",event=>{
  const button=event.target.closest("[data-tab],[data-open]");
  if (button) {event.preventDefault();active=button.dataset.tab || button.dataset.open;history.replaceState(null,"",active==="review"?"#review":location.pathname);render();}
  if(event.target.closest("#review-prev-page")){reviewPage--;render();}
  if(event.target.closest("#review-next-page")){reviewPage++;render();}
});
document.addEventListener("change",event=>{
  const id=event.target.id,value=event.target.value;
  if(id==="review-scope"){reviewScope=value;reviewYear="all";reviewDay="all";}
  else if(id==="review-year"){reviewYear=value;reviewDay="all";}
  else if(id==="review-day")reviewDay=value;
  else if(id==="review-strategy")reviewStrategy=value;
  else if(id==="review-from")reviewFrom=value;
  else if(id==="review-through")reviewThrough=value;
  else if(id==="review-search")reviewSearch=value;
  else return;
  reviewPage=0;render();
});
document.addEventListener("input",event=>{
  if(event.target.id==="review-search"){reviewSearch=event.target.value;reviewPage=0;render();}
});
$("refresh").addEventListener("click",load);
load();
