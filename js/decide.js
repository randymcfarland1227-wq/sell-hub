// ---------------------------------------------------------------------
// Optimize → Decide. Pick live items, see each site's live price and
// traffic, write down what you want done (price change, listing revamp,
// sell on another platform, end a listing, bundle with other listings -
// any, all or none), then "Add to production" turns the filled boxes into
// Planned tasks, one bucket per kind.
// Picks and notes stay in this browser until sent, so nothing is lost on a
// reload. Tasks are only ever written when you press the button, and they
// are only tasks: nothing ends or relists by itself.
// ---------------------------------------------------------------------
const DECIDE_KEY = 'sellHub.decide';
const DECIDE_FIELDS = [
  { id: 'price', label: 'Price change', ph: 'New price, e.g. 34.99', bucket: 'Price changes' },
  { id: 'revamp', label: 'Listing revamp', ph: 'New photos, retitle, fix description…', bucket: 'Listing revamps' },
  { id: 'other', label: 'Sell on other platform', ph: 'e.g. Facebook Marketplace, Depop', bucket: 'Sell on other platforms' },
];
// Pick-style options, stored as arrays (site labels / item IDs).
const DECIDE_LISTS = [
  { id: 'end', label: 'End listing', bucket: 'End listings' },
  { id: 'bundle', label: 'Bundle', bucket: 'Bundles' },
];
const DECIDE_KINDS = [...DECIDE_FIELDS, ...DECIDE_LISTS];
// Task text prefixes, so Planned tasks can sort each one into its bucket.
const DECIDE_PREFIX = { price: 'Price change: ', revamp: 'Listing revamp: ', other: 'Sell on other platform: ', end: 'End listing: ', bundle: 'Bundle with ' };
const BUNDLE_TAIL = ' · relist as one listing';
const DECIDE_EMPTY_HTML = `
  <div class="dc-empty card">
    <b>Pick items on the left to start.</b>
    <span>Each one gets its live prices and views per site, plus optional boxes. Fill only what you want: a price change on its own is fine.</span>
  </div>`;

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
  const e = decideState.entries[id] || (decideState.entries[id] = {});
  ['price', 'revamp', 'other', 'bundleNote'].forEach(k => { if (typeof e[k] !== 'string') e[k] = e[k] == null ? '' : String(e[k]); });
  ['end', 'bundle'].forEach(k => { if (!Array.isArray(e[k])) e[k] = []; });
  return e;
}
function decideHas(id, kind) {
  const e = decideState.entries[id];
  if (!e) return false;
  const v = e[kind];
  return Array.isArray(v) ? v.length > 0 : !!String(v || '').trim();
}
function decideFilled(id) {
  return DECIDE_KINDS.some(k => decideHas(id, k.id));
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

function decideShown() {
  const q = decideState.search.trim().toLowerCase();
  const items = decideItems();
  return q ? items.filter(it => `${itemShortName(it)} ${it.itemId} ${it.category}`.toLowerCase().includes(q)) : items;
}
function decidePickListHTML() {
  const shown = decideShown();
  const pickedSet = new Set(decideState.picked);
  return shown.length ? shown.map(it => `
    <label class="dc-pick${pickedSet.has(String(it.itemId)) ? ' is-on' : ''}">
      <input type="checkbox" data-pick="${escapeHtml(it.itemId)}"${pickedSet.has(String(it.itemId)) ? ' checked' : ''}>
      ${decideThumb(it)}
      <span class="dc-pick-name">${escapeHtml(itemShortName(it))}<small>${escapeHtml(it.itemId)} · ${priceTextFor(it)}</small></span>
    </label>`).join('') : '<div class="empty-state">Nothing matches.</div>';
}

// Full render: first open, Pick all, Clear, after sending. Picking one item,
// typing and the end/bundle controls update in place instead, so the list
// never jumps. The pick list and page scroll are kept here too.
function renderDecide() {
  const pane = document.getElementById('optPaneDecide');
  if (!pane) return;
  const oldList = pane.querySelector('.dc-pick-list');
  const listTop = oldList ? oldList.scrollTop : 0;
  const hadContent = !!oldList;
  const winY = window.scrollY;
  const items = decideItems();
  const liveIds = new Set(items.map(it => String(it.itemId)));
  // Anything that sold or came down since it was picked drops out quietly.
  if (state.inventory.length) decideState.picked = decideState.picked.filter(id => liveIds.has(id));
  const picked = decideState.picked.map(decideItemById).filter(Boolean);
  const counts = DECIDE_KINDS.map(k => ({ ...k, n: picked.filter(it => decideHas(it.itemId, k.id)).length }));
  const ready = picked.filter(it => decideFilled(it.itemId)).length;
  const q = decideState.search.trim();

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
        <div class="dc-pick-list">${decidePickListHTML()}</div>
      </aside>
      <section class="dc-work">${picked.length ? picked.map(decideRowHTML).join('') : DECIDE_EMPTY_HTML}</section>
    </div>
    <div class="dc-dock">
      <span class="dc-dock-note">${ready ? `${ready} item${ready === 1 ? '' : 's'} with changes` : 'Fill a box to send'}</span>
      <button type="button" class="btn dc-send" id="dcSend"${ready && !decideState.sending ? '' : ' disabled'}>${decideState.sending ? 'Adding…' : 'Add to production'}</button>
    </div>`;
  const list = pane.querySelector('.dc-pick-list');
  if (list) list.scrollTop = listTop;
  if (hadContent) window.scrollTo(window.scrollX, winY);
  wireDecide(pane);
}

function decideRowHTML(item) {
  const id = String(item.itemId);
  const e = decideEntry(id);
  const sites = decideSitesFor(item);
  const partners = e.bundle.map(decideItemById).filter(Boolean);
  const taken = new Set([id, ...e.bundle.map(String)]);
  const options = decideItems().filter(it => !taken.has(String(it.itemId)));
  return `
    <article class="dc-row card${decideFilled(id) ? ' is-filled' : ''}" data-row="${escapeHtml(id)}">
      <header class="dc-row-head">
        ${decideThumb(item)}
        <div class="dc-row-title">${itemLink(item, escapeHtml(itemShortName(item)))}<small>${escapeHtml(id)} · ${escapeHtml(categoryMeta(item.category).label)}${item.floorPrice ? ` · floor ${escapeHtml(moneyText(parseMoney(item.floorPrice)))}` : ''}</small></div>
        <button type="button" class="dc-remove" data-unpick="${escapeHtml(id)}" title="Take it off the list" aria-label="Remove ${escapeHtml(itemShortName(item))}">×</button>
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
            ? `<textarea rows="2" data-field="${f.id}" data-id="${escapeHtml(id)}" placeholder="${escapeHtml(f.ph)}">${escapeHtml(e[f.id] || '')}</textarea>`
            : `<input type="text" data-field="${f.id}" data-id="${escapeHtml(id)}" placeholder="${escapeHtml(f.ph)}" value="${escapeHtml(e[f.id] || '')}"${f.id === 'price' ? ' inputmode="decimal"' : ''}>`}
        </label>`).join('')}
      </div>
      <div class="dc-extra">
        <div class="dc-field dc-field-end">
          <span>End listing</span>
          <div class="dc-end-opts">${sites.length ? sites.map(s => `
            <label class="dc-check"><input type="checkbox" data-end="${escapeHtml(s.meta.label)}" data-id="${escapeHtml(id)}"${e.end.includes(s.meta.label) ? ' checked' : ''}> ${escapeHtml(s.meta.label)}</label>`).join('') : '<i>Not live anywhere</i>'}
          </div>
        </div>
        <div class="dc-field dc-field-bundle">
          <span>Bundle with</span>
          <div class="dc-bundle-line">
            ${partners.map(p => `<span class="dc-chip">${escapeHtml(itemShortName(p))} <small>${escapeHtml(p.itemId)}</small><button type="button" data-bundle-rm="${escapeHtml(p.itemId)}" data-id="${escapeHtml(id)}" aria-label="Remove ${escapeHtml(itemShortName(p))} from the bundle">×</button></span>`).join('')}
            <select data-bundle-add data-id="${escapeHtml(id)}" aria-label="Pair with another live listing">
              <option value="">${partners.length ? '+ Add another' : '+ Pair with a live listing…'}</option>
              ${options.map(it => `<option value="${escapeHtml(it.itemId)}">${escapeHtml(itemShortName(it))} · ${escapeHtml(it.itemId)}</option>`).join('')}
            </select>
          </div>
          ${partners.length ? `<input type="text" data-field="bundleNote" data-id="${escapeHtml(id)}" placeholder="Note (optional), e.g. sell as a set for $45" value="${escapeHtml(e.bundleNote || '')}">` : ''}
        </div>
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
const decideSel = v => (window.CSS && CSS.escape) ? CSS.escape(String(v)) : String(v).replace(/"/g, '\\"');

// Pick or unpick one item without rebuilding anything else.
function decideTogglePick(pane, id, on) {
  id = String(id);
  setDecidePick(id, on);
  pane.querySelectorAll(`[data-pick="${decideSel(id)}"]`).forEach(cb => {
    cb.checked = on;
    const lbl = cb.closest('.dc-pick');
    if (lbl) lbl.classList.toggle('is-on', on);
  });
  const work = pane.querySelector('.dc-work');
  const row = work.querySelector(`.dc-row[data-row="${decideSel(id)}"]`);
  if (on && !row) {
    const item = decideItemById(id);
    if (item) {
      const empty = work.querySelector('.dc-empty');
      if (empty) empty.remove();
      work.insertAdjacentHTML('beforeend', decideRowHTML(item));
    }
  }
  if (!on && row) row.remove();
  if (!work.querySelector('.dc-row')) work.innerHTML = DECIDE_EMPTY_HTML;
  refreshDecideCounts(pane);
}
function decideRedrawRow(pane, id) {
  const row = pane.querySelector(`.dc-row[data-row="${decideSel(id)}"]`);
  const item = decideItemById(id);
  if (row && item) row.outerHTML = decideRowHTML(item);
  refreshDecideCounts(pane);
}

// One set of delegated listeners on the pane; it survives full renders.
function wireDecide(pane) {
  if (pane.dataset.wired) return;
  pane.dataset.wired = '1';
  pane.addEventListener('input', ev => {
    const t = ev.target;
    if (t.id === 'dcSearch') {
      decideState.search = t.value;
      const list = pane.querySelector('.dc-pick-list');
      if (list) { list.innerHTML = decidePickListHTML(); list.scrollTop = 0; }
      const btn = pane.querySelector('#dcPickShown');
      if (btn) btn.textContent = t.value.trim() ? 'Pick shown' : 'Pick all';
      return;
    }
    if (t.dataset.field && t.dataset.id) {
      decideEntry(t.dataset.id)[t.dataset.field] = t.value;
      persistDecide();
      refreshDecideCounts(pane);
    }
  });
  pane.addEventListener('change', ev => {
    const t = ev.target;
    if (t.dataset.pick) { decideTogglePick(pane, t.dataset.pick, t.checked); return; }
    if (t.dataset.end && t.dataset.id) {
      const e = decideEntry(t.dataset.id);
      e.end = e.end.filter(l => l !== t.dataset.end);
      if (t.checked) e.end.push(t.dataset.end);
      persistDecide();
      refreshDecideCounts(pane);
      return;
    }
    if (t.hasAttribute('data-bundle-add') && t.dataset.id) {
      const v = t.value;
      if (!v) return;
      const e = decideEntry(t.dataset.id);
      if (!e.bundle.includes(v) && v !== t.dataset.id) e.bundle.push(v);
      persistDecide();
      decideRedrawRow(pane, t.dataset.id);
    }
  });
  pane.addEventListener('click', ev => {
    const t = ev.target.closest('button');
    if (!t || !pane.contains(t)) return;
    if (t.dataset.unpick) { decideTogglePick(pane, t.dataset.unpick, false); return; }
    if (t.dataset.bundleRm && t.dataset.id) {
      const e = decideEntry(t.dataset.id);
      e.bundle = e.bundle.filter(x => String(x) !== t.dataset.bundleRm);
      if (!e.bundle.length) e.bundleNote = '';
      persistDecide();
      decideRedrawRow(pane, t.dataset.id);
      return;
    }
    if (t.id === 'dcPickShown') {
      pane.querySelectorAll('[data-pick]').forEach(cb => setDecidePick(cb.dataset.pick, true));
      renderDecide();
      return;
    }
    if (t.id === 'dcClear') { decideState.picked = []; persistDecide(); renderDecide(); return; }
    if (t.id === 'dcSend') addToProduction();
  });
}
// Summary numbers, row highlights, the picked count and the dock.
function refreshDecideCounts(pane) {
  const picked = decideState.picked;
  DECIDE_KINDS.forEach(k => {
    const el = pane.querySelector(`.dc-sum-${k.id} b`);
    if (el) el.textContent = picked.filter(id => decideHas(id, k.id)).length;
  });
  const main = pane.querySelector('.dc-sum-main b');
  if (main) main.textContent = picked.length;
  const clear = pane.querySelector('#dcClear');
  if (clear) clear.disabled = !picked.length;
  pane.querySelectorAll('.dc-row').forEach(row => row.classList.toggle('is-filled', decideFilled(row.dataset.row)));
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

// Bundles join up: if A bundles with B and B (also picked) bundles back with
// A - or with C - that's one group and one task, written on whichever item
// was picked first.
function decideBundleGroups() {
  const groups = [];
  decideState.picked.forEach(id => {
    const e = decideState.entries[id];
    if (!e || !Array.isArray(e.bundle)) return;
    const partners = e.bundle.map(String).filter(p => p !== id && decideItemById(p));
    if (!partners.length) return;
    const touching = groups.filter(g => g.members.has(id) || partners.some(p => g.members.has(p)));
    let g = touching[0];
    if (!g) { g = { main: id, members: new Set([id]), contributors: [], notes: [] }; groups.push(g); }
    touching.slice(1).forEach(o => {
      o.members.forEach(m => g.members.add(m));
      g.contributors.push(...o.contributors);
      o.notes.forEach(n => { if (!g.notes.includes(n)) g.notes.push(n); });
      groups.splice(groups.indexOf(o), 1);
    });
    g.members.add(id);
    partners.forEach(p => g.members.add(p));
    g.contributors.push(id);
    const note = String(e.bundleNote || '').trim().replace(/\s+/g, ' ');
    if (note && !g.notes.includes(note)) g.notes.push(note);
  });
  return groups.map(g => {
    const partners = [...g.members].filter(m => m !== g.main).map(decideItemById).filter(Boolean);
    const task = `${DECIDE_PREFIX.bundle}${partners.map(p => `${p.itemId} (${itemShortName(p)})`).join(', ')}${BUNDLE_TAIL}${g.notes.length ? ` · ${g.notes.join('; ')}` : ''}`;
    return { id: g.main, field: 'bundle', task, bucket: 'Bundles', clear: g.contributors };
  });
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
    const liveSites = decideSitesFor(item).map(s => s.meta.label);
    const end = (Array.isArray(e.end) ? e.end : []).filter(l => liveSites.includes(l));
    if (end.length) batch.push({ id, field: 'end', task: DECIDE_PREFIX.end + end.join(', '), bucket: 'End listings' });
  });
  batch.push(...decideBundleGroups());
  if (!batch.length) return;
  const byBucket = DECIDE_KINDS.map(k => ({ label: k.bucket, n: batch.filter(b => b.field === k.id).length })).filter(b => b.n);
  if (!window.confirm(`Add to Planned tasks?\n\n${byBucket.map(b => `• ${b.label}: ${b.n} task${b.n === 1 ? '' : 's'}`).join('\n')}`)) return;

  decideState.sending = true;
  renderDecide();
  const sentIds = new Set();
  for (const b of batch) {
    const already = openTasksFor(b.id).includes(b.task);
    if (!already) await recordItemAction(b.id, 'Task', b.task);
    (b.clear || [b.id]).forEach(cid => {
      sentIds.add(cid);
      const e = decideState.entries[cid];
      if (!e) return;
      if (b.field === 'end' || b.field === 'bundle') e[b.field] = [];
      else e[b.field] = '';
      if (b.field === 'bundle') e.bundleNote = '';
    });
  }
  // Sent items leave the working list; picked items you hadn't filled stay.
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
