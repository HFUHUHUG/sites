let db, books = [], current = null, editing = false;
const $ = (id) => document.getElementById(id);
const isPhone = () => innerWidth <= 700;
const perShelf = () => (isPhone() ? Math.max(4, Math.floor((innerWidth - 70) / 52)) : 16);
const esc = (s = '') => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------- HTML sanitizer (book content is user HTML) ----------
const ALLOWED = new Set(['P', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'H2', 'H3', 'BLOCKQUOTE', 'UL', 'OL', 'LI', 'HR', 'DIV', 'SPAN', 'SECTION']);
function sanitize(html) {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html');
  const walk = (node) => {
    for (const el of [...node.children]) {
      if (!ALLOWED.has(el.tagName)) { el.replaceWith(...el.childNodes); continue; }
      for (const a of [...el.attributes]) if (!(a.name === 'class' && (a.value === 'dropcap' || a.value === 'page'))) el.removeAttribute(a.name);
      walk(el);
    }
  };
  const root = doc.body.firstChild; walk(root);
  return root.innerHTML;
}

function toast(msg) {
  const t = $('toast'); t.textContent = msg; t.classList.add('show');
  clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2500);
}

// ---------- bookshelf ----------
function spine(b) {
  const el = document.createElement('div');
  el.className = `book ${b.spine_style || 'leather'}`;
  el.style.setProperty('--c', b.cover_color);
  el.style.setProperty('--h', b.height || 100);
  // stable per-book thickness and a slight lean, so the shelf looks hand-filled
  let h = 0; for (const ch of (b.id || b.title || '')) h = (h * 31 + ch.charCodeAt(0)) | 0;
  el.style.setProperty('--w', 38 + Math.abs(h % 20) + 'px');
  if (Math.abs(h) % 7 === 0) el.style.setProperty('--lean', (h % 2 ? 4 : -4) + 'deg');
  el.innerHTML = `
    <div class="face spine"><div class="band"></div><span class="spine-title">${esc(b.title)}</span><span class="emblem">${esc(b.emblem)}</span><div class="band"></div></div>
    <div class="face cover-side">${esc(b.emblem)}</div>
    <div class="face back-side"></div>
    <div class="face top"></div>`;
  const tag = $('hoverTag');
  el.addEventListener('mouseenter', () => { tag.innerHTML = `<b>${esc(b.title)}</b><i>by ${esc(b.author)}</i>`; tag.classList.add('show'); });
  el.addEventListener('mousemove', (e) => { tag.style.left = e.clientX + 'px'; tag.style.top = e.clientY - 20 + 'px'; });
  el.addEventListener('mouseleave', () => tag.classList.remove('show'));
  el.addEventListener('click', () => tag.classList.remove('show'));
  return el;
}

function renderShelves(highlightId) {
  const q = $('filter').value.trim().toLowerCase();
  const list = books.filter((b) => !q || b.title.toLowerCase().includes(q) || b.author.toLowerCase().includes(q));
  const PER_SHELF = perShelf();
  const shelves = Math.max(3, Math.ceil(list.length / PER_SHELF));
  const bc = document.createElement('div'); bc.className = 'case-inner';
  $('bookcase').replaceChildren(bc);
  for (let s = 0; s < shelves; s++) {
    const shelf = document.createElement('div'); shelf.className = 'shelf';
    const chunk = list.slice(s * PER_SHELF, (s + 1) * PER_SHELF);
    chunk.forEach((b) => {
      const el = spine(b);
      if (b.id === highlightId) el.classList.add('new');
      el.onclick = () => openBook(b, el);
      shelf.appendChild(el);
    });
    if (s === 0 && !list.length) shelf.innerHTML = `<p class="empty">${q ? 'No book matches your search.' : 'The shelves are empty… write the first tome!'}</p>`;
    const letter = chunk[0] ? chunk[0].title[0].toUpperCase() : '';
    if (letter) shelf.insertAdjacentHTML('beforeend', `<span class="shelf-label">${esc(letter)} — ${esc(chunk[chunk.length - 1].title[0].toUpperCase())}</span>`);
    bc.appendChild(shelf);
  }
}

async function loadBooks(highlightId) {
  const { data, error } = await db.from('books').select('*').order('title');
  if (error) return toast('Error: ' + error.message);
  books = data; renderShelves(highlightId);
}

// ---------- book pages ----------
// A book is stored as <section class="page">…</section> blocks, one per page.
let pages = [], leaves = [], spread = 0, busy = false, focusP = 0;
// phones show one page at a time: side = which half of the open spread is on screen
let side = 'R';
function setSide(s) { side = s; $('stage').classList.toggle('side-l', s === 'L'); updateBar(); }
const FLIP_MS = 950;

function pageSize() {
  const w = $('book3d').offsetWidth, h = $('book3d').offsetHeight;
  return isPhone() ? { pw: Math.floor(w / 2 - 40), ph: Math.floor(h - 70) } : { pw: Math.floor(w / 2 - 96), ph: Math.floor(h - 100) };
}

// Split one long HTML flow into pages (used for books written before pages existed).
async function splitIntoPages(html) {
  await document.fonts.ready;
  const { pw, ph } = pageSize();
  const box = $('measure');
  box.innerHTML = `<div class="pg" style="position:relative;inset:auto;width:${pw}px;height:${ph}px"></div>`;
  const pg = box.firstChild, src = document.createElement('div'); src.innerHTML = html;
  const out = [];
  for (const node of [...src.childNodes]) {
    pg.appendChild(node);
    if (pg.scrollHeight > ph && pg.childNodes.length > 1) {
      pg.removeChild(node); out.push(pg.innerHTML); pg.innerHTML = ''; pg.appendChild(node);
    }
  }
  out.push(pg.innerHTML); box.innerHTML = '';
  return out;
}

async function parsePages(html) {
  const doc = new DOMParser().parseFromString(`<div>${html}</div>`, 'text/html').body.firstChild;
  const secs = [...doc.children].filter((e) => e.tagName === 'SECTION');
  if (secs.length) return secs.map((s) => s.innerHTML);
  if (!doc.textContent.trim()) return [''];
  return splitIntoPages(html);
}

const serialize = () => pages.map((p) => `<section class="page">${sanitize(p)}</section>`).join('');

// index in the full page list (0 = title page) → how many leaves must be turned to show it
const spreadFor = (j) => 1 + Math.ceil(j / 2);

function buildBook(b, turned = 0) {
  const date = new Date(b.updated_at || Date.now()).toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });
  const list = [`<div class="page-inner title-page">
      <h2 class="book-title">${esc(b.title)}</h2><p class="byline">by ${esc(b.author)}</p>
      <div class="ornament">${esc(b.emblem)}</div><p class="date">${date}</p></div>`];
  pages.forEach((p, i) => list.push(`<div class="pg${i ? '' : ' first'}" data-p="${i}">${p}</div><div class="pno">${i + 1}</div>`));
  list.push(`<div class="page-inner finis">❦ Finis ❦<small>Here ends “${esc(b.title)}”</small></div>`);
  if (list.length % 2) list.push('');

  const sides = [`<div class="face front"><h2>${esc(b.title)}</h2><div class="emb">${esc(b.emblem)}</div><div class="auth">${esc(b.author)}</div></div>
                  <div class="face back"><div class="endpaper"></div></div>`];
  for (let i = 0; i < list.length; i += 2)
    sides.push(`<div class="face front paper">${list[i]}</div><div class="face back paper">${list[i + 1]}</div>`);

  $('book3d').style.setProperty('--c', b.cover_color);
  $('book3d').classList.add('no-anim');
  $('leaves').innerHTML = sides.map((h, i) => `<div class="leaf${i ? '' : ' cover'}">${h}</div>`).join('');
  leaves = [...$('leaves').children];
  spread = Math.min(turned, leaves.length);
  leaves.forEach((l, i) => l.classList.toggle('turned', i < spread));
  restack();
  setEditable(editing);
  void $('book3d').offsetWidth;
  $('book3d').classList.remove('no-anim');
  updateBar();
}

function setEditable(on) {
  document.querySelectorAll('#leaves .pg').forEach((el) => { el.contentEditable = on ? 'true' : 'false'; });
}

// left stack: later leaves on top; right stack: earlier leaves on top
function restack() {
  leaves.forEach((l, i) => { if (!l.classList.contains('flipping')) l.style.zIndex = i < spread ? i + 1 : leaves.length - i + 1; });
  $('book3d').classList.toggle('at-end', spread >= leaves.length);
  $('book3d').classList.toggle('past-title', spread > 1);
}

function flip(i, forward) {
  const l = leaves[i];
  l.classList.add('flipping'); l.style.zIndex = 600;
  l.classList.toggle('turned', forward);
  clearTimeout(l._t);
  l._t = setTimeout(() => { l.classList.remove('flipping'); restack(); }, FLIP_MS);
}

async function turnTo(target, stagger = 0) {
  target = Math.max(1, Math.min(target, leaves.length));
  if (busy || target === spread) return;
  busy = true;
  document.activeElement?.blur?.();
  while (spread !== target) {
    const fwd = target > spread;
    const i = fwd ? spread : spread - 1;
    spread += fwd ? 1 : -1;
    flip(i, fwd); restack(); updateBar();
    await wait(stagger || FLIP_MS * 0.5);
  }
  busy = false;
}

function updateBar() {
  const left = (spread - 1) * 2 - 1, right = left + 1;          // page-list indexes visible now
  const num = (j) => (j >= 1 && j <= pages.length ? j : null);
  const shown = (isPhone() ? [side === 'L' ? num(left) : num(right)] : [num(left), num(right)]).filter(Boolean);
  if (isPhone()) {
    $('pageInfo').textContent = spread <= 1 && side === 'R' ? 'Title page' : shown.length ? `${shown[0]} / ${pages.length}` : 'The end';
    $('prevBtn').disabled = spread <= 1 && side === 'R';
    $('nextBtn').disabled = spread >= leaves.length;
    return;
  }
  $('pageInfo').textContent = spread <= 1 ? 'Title page' : spread >= leaves.length ? 'The end'
    : shown.length ? `Page ${shown.join('–')} of ${pages.length}` : 'The end';
  $('prevBtn').disabled = spread <= 1;
  $('nextBtn').disabled = spread >= leaves.length;
}

// ---------- open / close ----------
async function openBook(b, spineEl) {
  if (busy) return;
  current = b;
  $('editBtn').classList.remove('hidden'); $('delBtn').classList.remove('hidden');
  if (spineEl) spineEl.classList.add('leaving');
  await showClosedBook(b, sanitize(b.content || ''));
  if (spineEl) spineEl.classList.remove('leaving');
  await openCover();
}

async function showClosedBook(b, html) {
  const st = $('stage');
  st.className = 'stage';
  pages = await parsePages(html);
  buildBook(b, 0);
  void st.offsetWidth;
  st.classList.add('in');                 // book rises toward the viewer, still closed
  await wait(700);
}

async function openCover() {
  busy = true;
  $('stage').classList.add('open');      // slide to centre while the cover swings
  spread = 1; setSide('R'); flip(0, true); restack(); updateBar();
  await wait(FLIP_MS + 50);
  busy = false;
  $('stage').classList.add('ready');
}

async function closeBook() {
  if (busy) return;
  if (editing && !confirm('Close without publishing? Unsaved changes will be lost.')) return;
  setEditing(false);
  const st = $('stage');
  st.classList.remove('ready');
  setSide('R');
  if (spread > 1) { await turnTo(1, 110); await wait(FLIP_MS * 0.6); }
  busy = true;
  spread = 0; flip(0, false); restack();
  st.classList.remove('open');           // glide back as the cover shuts
  await wait(FLIP_MS + 50);
  st.classList.remove('in');             // sink away
  await wait(550);
  st.className = 'stage hidden'; busy = false; current = null; leaves = [];
}

// ---------- editing pages in place ----------
function setEditing(on) {
  editing = on;
  setEditable(on);
  $('stage').classList.toggle('editing', on);
  $('editBtn').textContent = on ? '📖 Done' : '✒ Edit';
}

function focusPage(p) {
  focusP = p;
  const el = document.querySelector(`#leaves .pg[data-p="${p}"]`);
  if (!el) return;
  el.focus();
  const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
  getSelection().removeAllRanges(); getSelection().addRange(r);
}

async function showPage(p) {
  await turnTo(spreadFor(p + 1));
  if (isPhone()) setSide((p + 1) % 2 ? 'L' : 'R');
  focusPage(p);
}

async function addPage() {
  if (busy) return;
  pages.splice(focusP + 1, 0, '');
  buildBook(current, spread);
  await showPage(focusP + 1);
}

async function removePage() {
  if (busy) return;
  if (pages.length === 1) return toast('A book needs at least one page.');
  const txt = (document.querySelector(`#leaves .pg[data-p="${focusP}"]`)?.textContent || '').trim();
  if (txt && !confirm(`Remove page ${focusP + 1} and its text?`)) return;
  pages.splice(focusP, 1);
  focusP = Math.min(focusP, pages.length - 1);
  buildBook(current, Math.min(spread, spreadFor(pages.length) ));
  await showPage(focusP);
}

// keep pages[] in sync and stop text from running off the bottom of a page
$('leaves').addEventListener('input', (e) => {
  const el = e.target.closest('.pg'); if (!el) return;
  if (el.scrollHeight > el.clientHeight + 2) {
    el.innerHTML = pages[+el.dataset.p];            // restore the last version that fit
    const r = document.createRange(); r.selectNodeContents(el); r.collapse(false);
    getSelection().removeAllRanges(); getSelection().addRange(r);
    el.classList.add('full'); setTimeout(() => el.classList.remove('full'), 600);
    toast('This page is full — press ＋ Page to continue on a new page.');
  }
  pages[+el.dataset.p] = el.innerHTML;
});
$('leaves').addEventListener('focusin', (e) => { const el = e.target.closest('.pg'); if (el) focusP = +el.dataset.p; });
$('leaves').addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key === 's') { e.preventDefault(); openPublish(); }
});

async function newBook() {
  if (busy) return;
  current = { id: null, title: 'Untitled Tome', author: localStorage.getItem('lore-author') || 'Anonymous', content: '', cover_color: '#2e4a7a', spine_style: 'leather', emblem: '✦', height: 100 };
  $('delBtn').classList.add('hidden');
  await showClosedBook(current, '');
  await openCover();
  setEditing(true);
  await showPage(0);
}

document.querySelectorAll('#toolbar [data-cmd]').forEach((btn) => {
  btn.onmousedown = (e) => e.preventDefault();
  btn.onclick = () => {
    const { cmd, arg } = btn.dataset;
    if (cmd === 'dropcap') {
      let n = getSelection().anchorNode;
      while (n && n.nodeName !== 'P' && !n.classList?.contains('pg')) n = n.parentNode;
      if (n && n.nodeName === 'P') n.classList.toggle('dropcap');
      return;
    }
    document.execCommand(cmd, false, arg ? `<${arg}>` : null);
  };
});
$('addPageBtn').onmousedown = $('delPageBtn').onmousedown = (e) => e.preventDefault();
$('addPageBtn').onclick = addPage;
$('delPageBtn').onclick = removePage;

// forward / back; on phones first slide to the other page of the spread, then turn the leaf
async function go(d) {
  if (busy) return;
  if (!isPhone()) return turnTo(spread + d);
  if (d > 0) {
    if (side === 'L' && spread < leaves.length) return setSide('R');
    if (spread >= leaves.length) return;
    await turnTo(spread + 1); setSide('L');
  } else {
    if (side === 'R' && spread > 1) return setSide('L');
    if (spread <= 1) return;
    await turnTo(spread - 1); setSide('R');
  }
}
// page turning: click right half → forward, left half → back (reading mode only)
$('book3d').addEventListener('click', (e) => {
  if (editing || !$('stage').classList.contains('ready') || swiped) return;
  if (isPhone()) return go(e.clientX > innerWidth / 2 ? 1 : -1);
  const r = $('book3d').getBoundingClientRect();
  turnTo(spread + (e.clientX > r.left + r.width / 2 ? 1 : -1));
});
// swipe left / right on touch screens
let tx = null, ty = 0, swiped = false;
$('book3d').addEventListener('touchstart', (e) => { tx = e.touches[0].clientX; ty = e.touches[0].clientY; swiped = false; }, { passive: true });
$('book3d').addEventListener('touchend', (e) => {
  if (tx === null || !$('stage').classList.contains('ready')) return;
  const dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty; tx = null;
  if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5 && !(editing && document.activeElement?.closest?.('.pg'))) {
    swiped = true; setTimeout(() => (swiped = false), 400); go(dx < 0 ? 1 : -1);
  }
});
$('prevBtn').onclick = () => go(-1);
$('nextBtn').onclick = () => go(1);

// ---------- publish dialog ----------
const P = { title: 'pTitle', author: 'pAuthor', cover_color: 'pColor', spine_style: 'pStyle', emblem: 'pEmblem', height: 'pHeight' };
function readForm() {
  const o = {}; for (const [k, id] of Object.entries(P)) o[k] = $(id).value;
  o.height = +o.height; o.title = o.title.trim() || 'Untitled'; o.author = o.author.trim() || 'Anonymous';
  return o;
}
function updatePreview() {
  const p = $('preview'); p.innerHTML = '';
  const s = spine(readForm()); p.appendChild(s);
}
function openPublish() {
  for (const [k, id] of Object.entries(P)) $(id).value = current[k];
  updatePreview(); $('publishDlg').showModal();
}
Object.values(P).forEach((id) => $(id).addEventListener('input', updatePreview));

$('publishDlg').addEventListener('close', async () => {
  if ($('publishDlg').returnValue !== 'ok') return;
  const row = { ...readForm(), content: serialize(), updated_at: new Date().toISOString() };
  localStorage.setItem('lore-author', row.author);
  const q = current.id ? db.from('books').update(row).eq('id', current.id).select().single()
                       : db.from('books').insert(row).select().single();
  const { data, error } = await q;
  if (error) return toast('Publish failed: ' + error.message);
  current = data; editing = false;
  toast(`“${data.title}” has been placed on the shelf ✦`);
  await closeBook();
  loadBooks(data.id);
});

// ---------- buttons ----------
$('newBook').onclick = newBook;
$('closeBtn').onclick = closeBook;
$('editBtn').onclick = () => { setEditing(!editing); if (editing) showPage(Math.max(0, Math.min(pages.length - 1, (spread - 1) * 2 - 1))); };
$('publishBtn').onclick = openPublish;
$('delBtn').onclick = async () => {
  if (!current?.id || !confirm(`Burn “${current.title}” forever? This cannot be undone.`)) return;
  const { error } = await db.from('books').delete().eq('id', current.id);
  if (error) return toast('Error: ' + error.message);
  editing = false; await closeBook(); loadBooks();
};
$('filter').oninput = () => renderShelves();
$('stage').onclick = (e) => { if (e.target.id === 'stage') closeBook(); };
document.addEventListener('keydown', (e) => {
  if ($('stage').classList.contains('hidden') || $('publishDlg').open) return;
  if (e.key === 'Escape') closeBook();
  if (e.target.closest?.('.pg')) return;
  if (e.key === 'ArrowRight') go(1);
  if (e.key === 'ArrowLeft') go(-1);
});

// ---------- gentle 3D parallax following the mouse ----------
document.addEventListener('mousemove', (e) => {
  const x = e.clientX / innerWidth - 0.5, y = e.clientY / innerHeight - 0.5;
  $('bookcase').style.setProperty('--ry', (x * 6).toFixed(2) + 'deg');
  $('bookcase').style.setProperty('--rx', (-y * 4).toFixed(2) + 'deg');
});

let lastPhone = isPhone();
addEventListener('resize', () => { if (isPhone() !== lastPhone) { lastPhone = isPhone(); if (!current) renderShelves(); updateBar(); } });

// ---------- install as an app (PWA) ----------
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});

// ---------- boot ----------
(async () => {
  ({ db } = await LoreConfig.load());
  await loadBooks();
  db.channel('books').on('postgres_changes', { event: '*', schema: 'public', table: 'books' }, () => { if (!current) loadBooks(); }).subscribe();
})();
