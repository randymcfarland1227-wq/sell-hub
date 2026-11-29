// ---------------------------------------------------------------------
// Sold: what has sold, where, how fast and for how much. Built from the
// Sales sheet joined to inventory (category, list price) and Item Actions
// (Listing Posted dates). Nothing is estimated: a sale with no net cash yet
// or an item with no listed date is shown as a gap, not filled in.
// ---------------------------------------------------------------------
const soldUi = { sort: 'recent', platform: 'all' };

function soldDayDiff(from, to) {
  const a = Date.parse(String(from).slice(0, 10)), b = Date.parse(String(to).slice(0, 10));
  return Number.isFinite(a) && Number.isFinite(b) ? Math.max(0, Math.round((b - a) / 86400000)) : null;
}
// When did it first go up? Earliest Listing Posted, then the earliest queue
// datePosted, then the inventory Date Listed column.
function soldListedDate(itemId) {
  const id = String(itemId);
  const dates = [];
  state.itemActions.forEach(a => { if (String(a.itemId) === id && a.action === 'Listing Posted' && a.date) dates.push(String(a.date).slice(0, 10)); });
  if (!dates.length) state.postingQueue.forEach(r => { if (String(r.itemId) === id && r.datePosted) dates.push(String(r.datePosted).slice(0, 10)); });
  const it = state.inventory.find(i => String(i.itemId) === id);
  if (!dates.length && it && it.dateListed) dates.push(String(it.dateListed).slice(0, 10));
  const valid = dates.filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  return valid[0] || '';
}
// The price it was listed at on the site it sold on: the last stat pull for
// that listing, else the sheet's List price.
function soldListPrice(sale, it) {
  const snap = latestMetricsByItemPlatform().get(String(sale.itemId) + '|' + platformMeta(sale.platform).id);
  const p = snap ? parseMoney(snap.price) : 0;
  return p || parseMoney(it && it.listPrice) || 0;
}
function soldRows() {
  const seen = new Set();
  return state.sales.filter(s => {
    const key = s.saleId || `${s.itemId}|${s.platform}|${s.dateSold}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return s.itemId || s.item;
  }).map(s => {
    const it = state.inventory.find(i => String(i.itemId) === String(s.itemId)) || null;
    const listed = soldListedDate(s.itemId);
    const sold = String(s.dateSold || '').slice(0, 10);
    const price = saleNumber(s.salePrice);
    const list = soldListPrice(s, it);
    return {
      sale: s, it,
      name: it ? itemShortName(it) : (s.item || s.itemId),
      cat: it ? categoryMeta(it.category) : { id: 'unmatched', label: 'Not in inventory', icon: '❔', color: '#8a94a6' },
      site: platformMeta(s.platform),
      sold, listed,
      days: listed && sold ? soldDayDiff(listed, sold) : null,
      price, list,
      pct: price && list ? price / list : null,
      net: saleNumber(s.netCash),
    };
  });
}
function soldAgg(rows) {
  const avg = arr => arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
  const days = rows.map(r => r.days).filter(d => d !== null);
  const nets = rows.map(r => r.net).filter(n => n !== null);
  const pcts = rows.map(r => r.pct).filter(p => p !== null);
  return {
    n: rows.length,
    gross: rows.reduce((s, r) => s + (r.price || 0), 0),
    net: nets.reduce((a, b) => a + b, 0), netKnown: nets.length,
    avgNet: avg(nets),
    avgDays: avg(days), daysKnown: days.length,
    avgPrice: avg(rows.map(r => r.price || 0)),
    avgPct: avg(pcts),
  };
}
const soldMoney = n => n === null || n === undefined ? '—' : '$' + (Math.round(n * 100) / 100).toFixed(2).replace(/\.00$/, '');
const soldDays = d => d === null || d === undefined ? '—' : `${Math.round(d)}d`;
const soldPct = p => p === null || p === undefined ? '—' : `${Math.round(p * 100)}%`;

function renderSoldView() {
  const root = document.getElementById('soldBody');
  if (!root) return;
  const all = soldRows();
  if (!all.length) {
    root.innerHTML = `<div class="empty-state">${state.sales && state.sales.length === 0 && !state.salesLoaded ? 'Loading sales…' : 'No sales recorded yet.'}</div>`;
    return;
  }
  const sites = [...new Map(all.map(r => [r.site.id, r.site])).values()].sort((a, b) => platformRank(a.id) - platformRank(b.id));
  const rows = soldUi.platform === 'all' ? all : all.filter(r => r.site.id === soldUi.platform);
  const tot = soldAgg(rows);

  // Answer first: which kind of item and which site are doing the work.
  const byCat = groupSold(rows, r => r.cat);
  const bySite = groupSold(rows, r => r.site);
  const topCat = byCat.slice().sort((a, b) => b.agg.n - a.agg.n || b.agg.gross - a.agg.gross)[0];
  const fastCat = byCat.filter(g => g.agg.daysKnown >= 2).sort((a, b) => a.agg.avgDays - b.agg.avgDays)[0];
  const topSite = bySite.slice().sort((a, b) => b.agg.n - a.agg.n)[0];
  const headline = [
    topCat && `<b>${escapeHtml(topCat.label)}</b> sells most (${topCat.agg.n} of ${tot.n})`,
    fastCat && `<b>${escapeHtml(fastCat.label)}</b> sells fastest (avg ${soldDays(fastCat.agg.avgDays)})`,
    topSite && soldUi.platform === 'all' && `<b>${escapeHtml(topSite.label)}</b> closes ${Math.round(topSite.agg.n / tot.n * 100)}% of sales`,
  ].filter(Boolean).join(' · ');

  const gaps = {
    net: rows.filter(r => r.net === null),
    listed: rows.filter(r => !r.listed),
    unmatched: rows.filter(r => !r.it),
  };
  const recordedIds = new Set(state.sales.map(s => String(s.itemId)));
  const unrecorded = state.inventory.filter(it => isSold(it) && !recordedIds.has(String(it.itemId)));

  root.innerHTML = `
    <p class="sd-headline">${headline}</p>
    <div class="sd-filter" role="tablist">
      <button type="button" data-sd-site="all" class="${soldUi.platform === 'all' ? 'active' : ''}">All sites <i>${all.length}</i></button>
      ${sites.map(s => `<button type="button" data-sd-site="${escapeHtml(s.id)}" class="${soldUi.platform === s.id ? 'active' : ''}" style="--site:${s.color}">${escapeHtml(s.label)} <i>${all.filter(r => r.site.id === s.id).length}</i></button>`).join('')}
    </div>
    <div class="stat-tiles sd-tiles">
      ${[
        { kind: 'sold', num: tot.n, lbl: 'Items sold', sub: rows.length ? `${rows.map(r => r.sold).sort()[0].slice(5)} to ${rows.map(r => r.sold).sort().slice(-1)[0].slice(5)}` : '' },
        { kind: 'value', num: soldMoney(tot.gross), lbl: 'Sale total', sub: `avg ${soldMoney(tot.avgPrice)} a sale` },
        { kind: 'net', num: soldMoney(tot.net), lbl: 'Net cash', sub: tot.netKnown < tot.n ? `${tot.n - tot.netKnown} sale${tot.n - tot.netKnown === 1 ? '' : 's'} not counted yet` : `avg ${soldMoney(tot.avgNet)} a sale` },
        { kind: 'pace', num: soldDays(tot.avgDays), lbl: 'Avg days to sell', sub: tot.daysKnown < tot.n ? `from ${tot.daysKnown} of ${tot.n} with a listed date` : 'listed → sold' },
        { kind: 'drop', num: soldPct(tot.avgPct), lbl: 'Sale vs list', sub: 'of the listed price, on average' },
      ].map(t => `<div class="stat-tile ${kpiClass(t.kind, t.num)}">${kpiIcon(t.kind)}<div class="num">${t.num}</div><div class="lbl">${t.lbl}</div><small>${escapeHtml(t.sub)}</small></div>`).join('')}
    </div>

    ${soldUi.platform === 'all' ? `
    <h3 class="subhead">By site</h3>
    <div class="sd-sites">${bySite.map(g => `
      <div class="sd-site card" style="--site:${g.color}">
        <div class="sd-site-name">${escapeHtml(g.label)}</div>
        <div class="sd-site-bar"><span style="width:${Math.round(g.agg.n / tot.n * 100)}%"></span></div>
        <div class="sd-site-nums"><b>${g.agg.n}</b> sold · ${soldMoney(g.agg.gross)} · avg ${soldDays(g.agg.avgDays)} · ${soldPct(g.agg.avgPct)} of list</div>
      </div>`).join('')}
    </div>` : ''}

    <div class="sd-cat-head">
      <h3 class="subhead">By category</h3>
      <label class="sort-control">Sort items
        <select id="sdSort">
          <option value="recent"${soldUi.sort === 'recent' ? ' selected' : ''}>Newest sale</option>
          <option value="fast"${soldUi.sort === 'fast' ? ' selected' : ''}>Fastest sale</option>
          <option value="price"${soldUi.sort === 'price' ? ' selected' : ''}>Highest sale</option>
          <option value="pct"${soldUi.sort === 'pct' ? ' selected' : ''}>Lowest % of list</option>
        </select>
      </label>
    </div>
    <div class="sd-cats">${byCat.sort((a, b) => b.agg.n - a.agg.n || b.agg.gross - a.agg.gross).map(g => `
      <details class="sd-cat card" style="--cat:${g.color}">
        <summary>
          <span class="sd-cat-name">${g.icon} ${escapeHtml(g.label)}</span>
          <span class="sd-cat-stat"><b>${g.agg.n}</b><i>sold</i></span>
          <span class="sd-cat-stat"><b>${soldMoney(g.agg.gross)}</b><i>total</i></span>
          <span class="sd-cat-stat"><b>${soldDays(g.agg.avgDays)}</b><i>avg days</i></span>
          <span class="sd-cat-stat"><b>${soldPct(g.agg.avgPct)}</b><i>of list</i></span>
          <span class="sd-cat-stat"><b>${g.agg.netKnown ? soldMoney(g.agg.avgNet) : '—'}</b><i>avg net</i></span>
        </summary>
        <div class="sd-items">
          <div class="sd-item sd-item-head"><span>Item</span><span>Site</span><span>Listed → sold</span><span>Days</span><span>Sold / list</span><span>Net</span></div>
          ${sortSold(g.rows).map(soldItemHTML).join('')}
        </div>
      </details>`).join('')}
    </div>

    ${(gaps.net.length || gaps.listed.length || gaps.unmatched.length || unrecorded.length) ? `
    <details class="sd-gaps card">
      <summary><b>Data gaps</b> <span class="sd-gap-note">left blank, not guessed</span></summary>
      <ul>
        ${gaps.net.length ? `<li><b>${gaps.net.length}</b> sale${gaps.net.length === 1 ? '' : 's'} with no net cash yet: ${gaps.net.map(r => escapeHtml(r.sale.itemId)).join(', ')}</li>` : ''}
        ${gaps.listed.length ? `<li><b>${gaps.listed.length}</b> with no listed date, so no days-to-sell: ${gaps.listed.map(r => escapeHtml(r.sale.itemId)).join(', ')}</li>` : ''}
        ${gaps.unmatched.length ? `<li><b>${gaps.unmatched.length}</b> sale${gaps.unmatched.length === 1 ? '' : 's'} not matched to an inventory row: ${gaps.unmatched.map(r => escapeHtml(r.sale.itemId || r.name)).join(', ')}</li>` : ''}
        ${unrecorded.length ? `<li><b>${unrecorded.length}</b> marked Sold in inventory with no Sales row: ${unrecorded.map(it => escapeHtml(it.itemId)).join(', ')}</li>` : ''}
      </ul>
    </details>` : ''}`;

  root.querySelectorAll('[data-sd-site]').forEach(b => b.addEventListener('click', () => { soldUi.platform = b.dataset.sdSite; renderSoldView(); }));
  const sortSel = root.querySelector('#sdSort');
  if (sortSel) sortSel.addEventListener('change', () => {
    soldUi.sort = sortSel.value;
    const open = [...root.querySelectorAll('details.sd-cat')].map(d => d.open);
    renderSoldView();
    root.querySelectorAll('details.sd-cat').forEach((d, i) => { d.open = !!open[i]; });
  });
}
function groupSold(rows, metaFn) {
  const m = new Map();
  rows.forEach(r => {
    const meta = metaFn(r);
    if (!m.has(meta.id)) m.set(meta.id, { key: meta.id, label: meta.label, icon: meta.icon || '', color: meta.color, rows: [] });
    m.get(meta.id).rows.push(r);
  });
  return [...m.values()].map(g => ({ ...g, agg: soldAgg(g.rows) }));
}
function sortSold(rows) {
  const r = rows.slice();
  const nil = v => v === null || v === undefined;
  if (soldUi.sort === 'fast') return r.sort((a, b) => (nil(a.days) ? 1e9 : a.days) - (nil(b.days) ? 1e9 : b.days));
  if (soldUi.sort === 'price') return r.sort((a, b) => (b.price || 0) - (a.price || 0));
  if (soldUi.sort === 'pct') return r.sort((a, b) => (nil(a.pct) ? 9 : a.pct) - (nil(b.pct) ? 9 : b.pct));
  return r.sort((a, b) => b.sold.localeCompare(a.sold));
}
function soldItemHTML(r) {
  const name = r.it ? itemLink(r.it, escapeHtml(r.name)) : escapeHtml(r.name);
  return `
    <div class="sd-item">
      <span class="sd-item-name">${name}<small>${escapeHtml(r.sale.itemId || '')}</small></span>
      <span><span class="sd-chip" style="--site:${r.site.color}">${escapeHtml(r.site.short || r.site.label)}</span></span>
      <span class="sd-dates">${r.listed ? escapeHtml(r.listed.slice(5)) : '<i class="sd-gap">no date</i>'} → ${escapeHtml(r.sold.slice(5))}</span>
      <span class="sd-days">${r.days !== null ? soldDays(r.days) : '<i class="sd-gap">—</i>'}</span>
      <span>${soldMoney(r.price)} <small>/ ${r.list ? soldMoney(r.list) : '—'}${r.pct !== null ? ` · ${soldPct(r.pct)}` : ''}</small></span>
      <span>${r.net !== null ? soldMoney(r.net) : '<i class="sd-gap">not yet</i>'}</span>
    </div>`;
}
