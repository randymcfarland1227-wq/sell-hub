// ---------------------------------------------------------------------
// Optimize → Decide. Pick live items, see each site's live price and
// traffic, write down what you want done (price change, listing revamp,
// sell on another platform - any, all or none), then "Add to production"
// turns the filled boxes into Planned tasks, one bucket per kind.
// Picks and notes stay in this browser until sent, so nothing is lost on a
// reload. Tasks are only ever written when you press the button.
// ---------------------------------------------------------------------
const DECIDE_KEY = 'sellHub.decide';
const DECIDE_FIELDS = [
  { id: 'price', label: 'Price change', ph: 'New price, e.g. 34.99', bucket: 'Price changes' },
  { id: 'revamp', label: 'Listing revamp', ph: 'New photos, retitle, fix description…', bucket: 'Listing revamps' },
  { id: 'other', label: 'Sell on other platform', ph: 'e.g. Facebook Marketplace, Depop', bucket: 'Sell on other platforms' },
];
// Task text prefixes, so Planned tasks can sort each one into its bucket.
const DECIDE_PREFIX = { price: 'Price change: ', revamp: 'Listing revamp: ', other: 'Sell on other platform: ' };

const decideState = (() => {
  const saved = localGet(DECIDE_KEY, {});
  return {
    picked: Array.isArray(saved.picked) ? saved.picked.map(String) : [],
    entries: saved.entries && typeof saved.entries === 'object' ? saved.entries : {},
    search: '',
    sending: false,
  };
})();
function persistDecide() {
  try { localSet(DECIDE_KEY, { picked: decideState.picked, entries: decideState.entries }); } catch { /* private mode */ }
}

function decideItems() {
  return state.inventory.filter(isLiveItem)
    .sort((a, b) => itemShortName(a).localeCompare(itemShortName(b)));
}
function decideItemById(id) {
  return state.inventory.find(it => String(it.itemId) === String(id));
}
function decideEntry(id) {
  return decideState.entries[id] || (decideState.entries[id] = { price: '', revamp: '', other: '' });
}
function decideFilled(id) {
  const e = decideState.entries[id];
  return !!e && DECIDE_FIELDS.some(f => String(e[f.id] || '').trim());
}

// The newest stat row for this listing that carries a price. Some pulls
// (the eBay API) leave price blank, which would otherwise hide the price.
function decideLastPrice(itemId, pid) {
  let best = null;
  state.metrics.forEach(m => {
    if (String(m.itemId) !== String(itemId) || platformMeta(m.platform).id !== pid || !(parseMoney(m.price) > 0)) return;
    const d = String(m.date || '').slice(0, 10);
    if (!best || d >= best.date) best = { date: d, price: parseMoney(m.price) };
  });
  return best;
}
// Per site: live price and the latest traffic numbers for that listing.
function decideSitesFor(item) {
  const map = latestMetricsByItemPlatform();
  const live = new Map(livePricesFor(item).map(r => [r.meta.id, r.price]));
  return platformsStatusFor(item).done.map(d => {
    const snap = map.get(item.itemId + '|' + d.meta.id);
    const n = k => Number(snap && snap[k]) || 0;
    const likeWord = d.meta.id === 'ebay' ? 'watching' : 'likes';
    const stats = [
      n('views') && `${n('views')} views`,
      n('impressions') && `${n('impressions')} impr.`,
      n('clicks') && `${n('clicks')} clicks`,
      n('watchers') && `${n('watchers')} ${likeWord}`,
    ].filter(Boolean);
    const last = live.has(d.meta.id) ? null : decideLastPrice(item.itemId, d.meta.id);
    return {
      meta: d.meta,
      url: d.entry && d.entry.listingUrl,
      price: live.has(d.meta.id) ? live.get(d.meta.id) : last ? last.price : 0,
      priceAsOf: last ? last.date.slice(5) : '',
      stats,
      asOf: snap ? String(snap.date || '').slice(5, 10) : '',
    };
  });
}

function decideThumb(item) {
  const src = photoForItem(item.itemId);
  return src ? `<img class="dc-thumb" src="${escapeHtml(src)}" alt="" loading="lazy">` : `<span class="dc-thumb dc-thumb-empty">${categoryMeta(item.category).icon}</span>`;
}

function renderDecide() {
  const pane = document.getElementById('optPaneDecide');
  if (!pane) return;
  const items = decideItems();
  const liveIds = new Set(items.map(it => String(it.itemId)));
  // Anything that sold or came down since it was picked drops out quietly.
  if (state.inventory.length) decideState.picked = decideState.picked.filter(id => liveIds.has(id));
  const picked = decideState.picked.map(decideItemById).filter(Boolean);
  const counts = DECIDE_FIELDS.map(f => ({ ...f, n: picked.filter(it => String((decideState.entries[it.itemId] || {})[f.id] || '').trim()).length }));
  const ready = picked.filter(it => decideFilled(it.itemId)).length;
  const q = decideState.search.trim().toLowerCase();
  const shown = q ? items.filter(it => `${itemShortName(it)} ${it.itemId} ${it.category}`.toLowerCase().includes(q)) : items;
  const pickedSet = new Set(decideState.picked);

  pane.innerHTML = `
    <div class="dc-summary">
      <div class="dc-sum-main"><b>${picked.length}</b><span>picked of ${items.length} live</span></div>
      ${counts.map(c => `<div class="dc-sum dc-sum-${c.id}"><b>${c.n}</b><span>${escapeHtml(c.label)}</span></div>`).join('')}
    </div>
    <div class="dc-layout">
      <aside class="dc-picker card">
        <div class="dc-picker-head">
          <h3>Live inventory</h3>
          <input type="search" id="dcSearch" class="dc-search" placeholder="Search name, ID, category" value="${escapeHtml(decideState.search)}" autocomplete="off">
          <div class="dc-picker-tools">
            <button type="button" class="btn secondary small" id="dcPickShown">Pick ${q ? 'shown' : 'all'}</button>
            <button type="button" class="btn secondary small" id="dcClear"${picked.length ? '' : ' disabled'}>Clear picks</button>
          </div>
        </div>
        <div class="dc-pick-list">${shown.length ? shown.map(it => `
          <label class="dc-pick${pickedSet.has(String(it.itemId)) ? ' is-on' : ''}">
            <input type="checkbox" data-pick="${escapeHtml(it.itemId)}"${pickedSet.has(String(it.itemId)) ? ' checked' : ''}>
            ${decideThumb(it)}
            <span class="dc-pick-name">${escapeHtml(itemShortName(it))}<small>${escapeHtml(it.itemId)} · ${priceTextFor(it)}</small></span>
          </label>`).join('') : '<div class="empty-state">Nothing matches.</div>'}
        </div>
      </aside>
      <section class="dc-work">
        ${picked.length ? picked.map(decideRowHTML).join('') : `
          <div class="dc-empty card">
            <b>Pick items on the left to start.</b>
            <span>Each one gets its live prices and views per site, plus three optional boxes. Fill only what you want: a price change on its own is fine.</span>
          </div>`}
      </section>
    </div>
    <div class="dc-dock">
      <span class="dc-dock-note">${ready ? `${ready} item${ready === 1 ? '' : 's'} with changes` : 'Fill a box to send'}</span>
      <button type="button" class="btn dc-send" id="dcSend"${ready && !decideState.sending ? '' : ' disabled'}>${decideState.sending ? 'Adding…' : 'Add to production'}</button>
    </div>`;
  wireDecide(pane);
}

function decideRowHTML(item) {
  const e = decideEntry(item.itemId);
  const sites = decideSitesFor(item);
  return `
    <article class="dc-row card${decideFilled(item.itemId) ? ' is-filled' : ''}" data-row="${escapeHtml(item.itemId)}">
      <header class="dc-row-head">
        ${decideThumb(item)}
        <div class="dc-row-title">${itemLink(item, escapeHtml(itemShortName(item)))}<small>${escapeHtml(item.itemId)} · ${escapeHtml(categoryMeta(item.category).label)}${item.floorPrice ? ` · floor ${escapeHtml(moneyText(parseMoney(item.floorPrice)))}` : ''}</small></div>
        <button type="button" class="dc-remove" data-unpick="${escapeHtml(item.itemId)}" title="Take it off the list" aria-label="Remove ${escapeHtml(itemShortName(item))}">×</button>
      </header>
      <div class="dc-sites">${sites.map(s => `
        <div class="dc-site">
          <span class="dc-site-chip" style="--site:${s.meta.color}">${s.url ? `<a href="${escapeHtml(s.url)}" target="_blank" rel="noopener">${escapeHtml(s.meta.label)}</a>` : escapeHtml(s.meta.label)}</span>
          <b class="dc-site-price"${s.priceAsOf ? ` title="Last price seen ${escapeHtml(s.priceAsOf)}"` : ''}>${s.price ? escapeHtml(moneyText(s.price)) : '—'}</b>
          <span class="dc-site-stats">${s.stats.length ? escapeHtml(s.stats.join(' · ')) : 'no stats yet'}${s.asOf ? ` <i>${escapeHtml(s.asOf)}</i>` : ''}</span>
        </div>`).join('')}
      </div>
      <div class="dc-fields">${DECIDE_FIELDS.map(f => `
        <label class="dc-field dc-field-${f.id}">
          <span>${escapeHtml(f.label)}</span>
          ${f.id === 'revamp'
            ? `<textarea rows="2" data-field="${f.id}" data-id="${escapeHtml(item.itemId)}" placeholder="${escapeHtml(f.ph)}">${escapeHtml(e[f.id] || '')}</textarea>`
            : `<input type="text" data-field="${f.id}" data-id="${escapeHtml(item.itemId)}" placeholder="${escapeHtml(f.ph)}" value="${escapeHtml(e[f.id] || '')}"${f.id === 'price' ? ' inputmode="decimal"' : ''}>`}
        </label>`).join('')}
      </div>
    </article>`;
}

function setDecidePick(id, on) {
  id = String(id);
  const has = decideState.picked.includes(id);
  if (on && !has) decideState.picked.push(id);
  if (!on && has) decideState.picked = decideState.picked.filter(x => x !== id);
  persistDecide();
}

function wireDecide(pane) {
  const search = pane.querySelector('#dcSearch');
  search.addEventListener('input', () => {
    decideState.search = search.value;
    const pos = search.selectionStart;
    renderDecide();
    const again = document.getElementById('dcSearch');
    again.focus();
    try { again.setSelectionRange(pos, pos); } catch { /* not a text input */ }
  });
  pane.querySelectorAll('[data-pick]').forEach(cb => cb.addEventListener('change', () => { setDecidePick(cb.dataset.pick, cb.checked); renderDecide(); }));
  pane.querySelectorAll('[data-unpick]').forEach(btn => btn.addEventListener('click', () => { setDecidePick(btn.dataset.unpick, false); renderDecide(); }));
  pane.querySelector('#dcPickShown').addEventListener('click', () => {
    pane.querySelectorAll('[data-pick]').forEach(cb => setDecidePick(cb.dataset.pick, true));
    renderDecide();
  });
  pane.querySelector('#dcClear').addEventListener('click', () => { decideState.picked = []; persistDecide(); renderDecide(); });
  pane.querySelectorAll('[data-field]').forEach(inp => inp.addEventListener('input', () => {
    decideEntry(inp.dataset.id)[inp.dataset.field] = inp.value;
    persistDecide();
    const row = inp.closest('.dc-row');
    if (row) row.classList.toggle('is-filled', decideFilled(inp.dataset.id));
    refreshDecideCounts(pane);
  }));
  pane.querySelector('#dcSend').addEventListener('click', addToProduction);
}
// Typing shouldn't re-render the rows (it would steal focus), so only the
// summary numbers and the dock update as you go.
function refreshDecideCounts(pane) {
  const picked = decideState.picked;
  DECIDE_FIELDS.forEach(f => {
    const el = pane.querySelector(`.dc-sum-${f.id} b`);
    if (el) el.textContent = picked.filter(id => String((decideState.entries[id] || {})[f.id] || '').trim()).length;
  });
  const ready = picked.filter(decideFilled).length;
  pane.querySelector('.dc-dock-note').textContent = ready ? `${ready} item${ready === 1 ? '' : 's'} with changes` : 'Fill a box to send';
  pane.querySelector('#dcSend').disabled = !ready || decideState.sending;
}

// A price box holding a plain number below what's live becomes a proper
// "Price cut to $X on <Site> (was $Y) · your call" task - the same format as
// the item panel's Plan a price cut, so Done logs the Price Drop and the
// daily run carries it out (after any live offer ends). Anything else
// (a raise, "10% off", a note) is kept word for word.
function decidePriceTask(item, raw) {
  const text = String(raw || '').trim();
  const num = /^\$?\s*\d+(\.\d{1,2})?$/.test(text) ? parseMoney(text) : null;
  if (num) {
    const fallback = parseMoney(item.listPrice);
    const was = decideSitesFor(item).map(s => ({ site: s.meta.label, from: s.price || fallback })).filter(w => w.from > 0);
    const higher = was.filter(w => w.from > num);
    if (higher.length) return priceCutTaskText(num, higher);
    return `${DECIDE_PREFIX.price}${moneyText(num)}${was.length ? ` (now ${was.map(w => `${w.site} ${moneyText(w.from)}`).join(', ')})` : ''}`;
  }
  return DECIDE_PREFIX.price + text;
}

async function addToProduction() {
  if (decideState.sending) return;
  const batch = [];
  decideState.picked.forEach(id => {
    const item = decideItemById(id);
    const e = decideState.entries[id];
    if (!item || !e) return;
    DECIDE_FIELDS.forEach(f => {
      const v = String(e[f.id] || '').trim();
      if (!v) return;
      const task = f.id === 'price' ? decidePriceTask(item, v) : DECIDE_PREFIX[f.id] + v.replace(/\s+/g, ' ');
      batch.push({ id, field: f.id, task, bucket: f.bucket });
    });
  });
  if (!batch.length) return;
  const byBucket = DECIDE_FIELDS.map(f => ({ label: f.bucket, n: batch.filter(b => b.field === f.id).length })).filter(b => b.n);
  if (!window.confirm(`Add to Planned tasks?\n\n${byBucket.map(b => `• ${b.label}: ${b.n} item${b.n === 1 ? '' : 's'}`).join('\n')}`)) return;

  decideState.sending = true;
  renderDecide();
  for (const b of batch) {
    const already = openTasksFor(b.id).includes(b.task);
    if (!already) await recordItemAction(b.id, 'Task', b.task);
    const e = decideState.entries[b.id];
    if (e) e[b.field] = '';
  }
  // Sent items leave the working list; picked items you hadn't filled stay.
  const sentIds = new Set(batch.map(b => b.id));
  decideState.picked = decideState.picked.filter(id => !sentIds.has(id));
  sentIds.forEach(id => { if (!decideFilled(id)) delete decideState.entries[id]; });
  decideState.sending = false;
  persistDecide();
  renderDecide();
  if (typeof renderTaskList === 'function') { renderTaskList(); renderActionSummary(); }
  notifyWorkroom();
  const note = document.createElement('div');
  note.className = 'dc-toast';
  note.innerHTML = `Added ${batch.length} task${batch.length === 1 ? '' : 's'} to Planned tasks. <button type="button" class="btn small">Open</button>`;
  note.querySelector('button').addEventListener('click', () => { note.remove(); scrollToSection('sec-tasks'); });
  document.body.appendChild(note);
  setTimeout(() => note.remove(), 7000);
}

// Moves / Decide switch inside Optimize. The choice sticks per browser.
function setOptimizePane(pane) {
  const decide = pane === 'decide';
  document.querySelectorAll('[data-opt-pane]').forEach(b => {
    const on = b.dataset.optPane === pane;
    b.classList.toggle('active', on);
    b.setAttribute('aria-selected', String(on));
  });
  const ov = document.getElementById('optPaneOverview');
  const dc = document.getElementById('optPaneDecide');
  if (ov) ov.hidden = decide;
  if (dc) dc.hidden = !decide;
  try { localStorage.setItem('sellHub.optPane', pane); } catch { /* ignore */ }
  if (decide) renderDecide();
}
document.querySelectorAll('[data-opt-pane]').forEach(b => b.addEventListener('click', () => setOptimizePane(b.dataset.optPane)));
(() => {
  let saved = 'overview';
  try { saved = localStorage.getItem('sellHub.optPane') || 'overview'; } catch { /* ignore */ }
  if (/[?&]pane=decide\b/.test(location.search)) saved = 'decide';
  setOptimizePane(saved === 'decide' ? 'decide' : 'overview');
})();
