let db, books = [], current = null, editing = false, bookPw = null;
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
  if (error) {
    // offline (or Supabase unreachable): fall back to the last copy we saw
    const cached = JSON.parse(localStorage.getItem('lore-books-cache') || 'null');
    if (!cached) return toast('Error: ' + error.message);
    books = cached; renderShelves(highlightId);
    return toast('Offline — showing the books saved on this device');
  }
  books = data; renderShelves(highlightId);
  try { localStorage.setItem('lore-books-cache', JSON.stringify(data)); } catch { /* storage full */ }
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
  if (!editing && $('stage').classList.contains('ready')) rustle();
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
    return markState();
  }
  $('pageInfo').textContent = spread <= 1 ? 'Title page' : spread >= leaves.length ? 'The end'
    : shown.length ? `Page ${shown.join('–')} of ${pages.length}` : 'The end';
  $('prevBtn').disabled = spread <= 1;
  $('nextBtn').disabled = spread >= leaves.length;
  markState();
}

// ---------- open / close ----------
async function openBook(b, spineEl) {
  if (busy) return;
  current = b; bookPw = null;
  $('editBtn').classList.remove('hidden'); $('delBtn').classList.remove('hidden');
  if (spineEl) spineEl.classList.add('leaving');
  await showClosedBook(b, sanitize(b.content || ''));
  if (spineEl) spineEl.classList.remove('leaving');
  await openCover();
  const p = getPos(b.id);
  if (p > 0 && p < pages.length) { await goToPage(p); toast(`Continuing from page ${p + 1}`); }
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
  togglePanel(false); $('setPop').classList.add('hidden');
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
  bookPw = null;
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
async function go(d) { await move(d); savePos(); }
async function move(d) {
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
  go(e.clientX > r.left + r.width / 2 ? 1 : -1);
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
  $('pPw').value = ''; $('pPwOff').checked = false;
  $('pPwOffRow').classList.toggle('hidden', !current.has_pw);
  updatePreview(); $('publishDlg').showModal();
}
Object.values(P).forEach((id) => $(id).addEventListener('input', updatePreview));

$('publishDlg').addEventListener('close', async () => {
  if ($('publishDlg').returnValue !== 'ok') return;
  const row = { ...readForm(), content: serialize(), updated_at: new Date().toISOString() };
  localStorage.setItem('lore-author', row.author);
  const newPw = $('pPw').value, dropPw = $('pPwOff').checked;
  let data, error;
  if (current.id && current.has_pw) {
    // protected book, edited with its password: the database checks it and keeps the old version
    ({ error } = await db.rpc('save_book_with_pw', { p_id: current.id, p_pw: bookPw, p_row: row }));
    if (error) return toast(/wrong password/.test(error.message) ? 'Wrong password — the book was not saved.' : 'Publish failed: ' + error.message);
    data = { ...current, ...row };
  } else {
    // keep the previous text so it can be restored from History
    if (current.id && current.content) await db.from('book_versions').insert({ book_id: current.id, title: current.title, content: current.content });
    const q = current.id ? db.from('books').update(row).eq('id', current.id).select().single()
                         : db.from('books').insert(row).select().single();
    ({ data, error } = await q);
    if (error) return toast('Publish failed: ' + error.message);
  }
  if (newPw || dropPw) {
    const r = await db.rpc('set_book_password', { p_id: data.id, p_new: dropPw ? null : newPw, p_old: bookPw });
    if (r.error) toast(/set_book_password|function/.test(r.error.message) ? 'Saved, but passwords need supabase/library-book-passwords.sql first.' : 'Saved, but the password was not changed: ' + r.error.message);
    else { data.has_pw = !dropPw; bookPw = dropPw ? null : newPw; }
  }
  current = data; editing = false;
  toast(`“${data.title}” has been placed on the shelf ✦`);
  await closeBook();
  loadBooks(data.id);
});

// ---------- buttons ----------
$('newBook').onclick = newBook;
$('closeBtn').onclick = closeBook;
$('editBtn').onclick = async () => {
  if (!editing && current?.has_pw && !bookPw && !(await unlockBook())) return;
  setEditing(!editing); if (editing) { const left = (spread - 1) * 2 - 1; showPage(Math.max(0, Math.min(pages.length - 1, isPhone() ? (side === 'R' ? left + 1 : left) - 1 : left))); } };
$('publishBtn').onclick = openPublish;

// protected books: ask for the edit password and let the database check it
function unlockBook() {
  return new Promise((done) => {
    const dlg = $('pwDlg'); $('bPw').value = ''; $('bPwErr').textContent = '';
    const submit = async (e) => {
      if (e.submitter?.value !== 'ok') return;
      e.preventDefault();
      const { data, error } = await db.rpc('book_pw_ok', { p_id: current.id, p_pw: $('bPw').value });
      if (error) return ($('bPwErr').textContent = error.message);
      if (!data) return ($('bPwErr').textContent = 'Wrong password.');
      bookPw = $('bPw').value; dlg.close();
    };
    $('pwForm').addEventListener('submit', submit);
    dlg.addEventListener('close', () => { $('pwForm').removeEventListener('submit', submit); done(!!bookPw); }, { once: true });
    dlg.showModal();
  });
}
$('delBtn').onclick = async () => {
  if (!current?.id || !confirm(`Burn “${current.title}” forever? This cannot be undone.`)) return;
  if (current.has_pw && !bookPw && !(await unlockBook())) return;
  const { error } = current.has_pw
    ? await db.rpc('delete_book_with_pw', { p_id: current.id, p_pw: bookPw })
    : await db.from('books').delete().eq('id', current.id);
  if (error) return toast(/wrong password/.test(error.message) ? 'Wrong password.' : 'Error: ' + error.message);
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

// ---------- reading position & bookmarks (kept on this device) ----------
const store = (k, d) => JSON.parse(localStorage.getItem(k) || 'null') ?? d;
const keep = (k, v) => localStorage.setItem(k, JSON.stringify(v));
// page index (0-based) currently on screen; -1 = title page
function curPage() {
  const left = (spread - 1) * 2 - 1, right = left + 1;
  const j = isPhone() ? (side === 'L' ? left : right) : (left >= 1 ? left : right);
  return Math.min(j - 1, pages.length - 1);
}
const getPos = (id) => store('lore-pos', {})[id] ?? -1;
function savePos() {
  if (!current?.id || editing || !leaves.length) return;
  const all = store('lore-pos', {}); all[current.id] = curPage(); keep('lore-pos', all);
}
async function goToPage(p) {
  await turnTo(spreadFor(p + 1));
  if (isPhone()) setSide((p + 1) % 2 ? 'L' : 'R');
  savePos();
}
const marksOf = () => (current?.id ? store('lore-marks', {})[current.id] || [] : []);
function markState() { $('markBtn').classList.toggle('on', marksOf().includes(curPage())); }
$('markBtn').onclick = () => {
  if (!current?.id) return toast('Publish the book first to bookmark it.');
  const p = curPage(); if (p < 0) return toast('Turn to a page to bookmark it.');
  const all = store('lore-marks', {}); const m = new Set(all[current.id] || []);
  m.has(p) ? m.delete(p) : m.add(p);
  all[current.id] = [...m].sort((a, b) => a - b); keep('lore-marks', all);
  markState(); toast(m.has(p) ? `Bookmarked page ${p + 1}` : 'Bookmark removed');
  if ($('navPanel').classList.contains('open')) fillPanel();
};

// ---------- contents / search panel ----------
const textOf = (html) => { const d = document.createElement('div'); d.innerHTML = html; return d; };
function fillPanel() {
  const toc = [];
  pages.forEach((h, i) => textOf(h).querySelectorAll('h2,h3').forEach((el) => {
    const t = el.textContent.trim(); if (t) toc.push(`<a data-go="${i}" class="${el.tagName === 'H3' ? 'sub' : ''}">${esc(t)}<span>${i + 1}</span></a>`);
  }));
  $('tocList').innerHTML = toc.join('') || '<p class="muted">No headings yet — use the H button while editing.</p>';
  const m = marksOf();
  $('markList').innerHTML = m.map((i) => `<a data-go="${i}">Page ${i + 1}<span>${esc(textOf(pages[i] || '').textContent.trim().slice(0, 40))}…</span></a>`).join('')
    || '<p class="muted">Press 🔖 to mark a page.</p>';
  find();
}
function find() {
  const q = $('findIn').value.trim().toLowerCase();
  if (q.length < 2) return ($('findRes').innerHTML = '');
  const out = [];
  pages.forEach((h, i) => {
    const t = textOf(h).textContent.replace(/\s+/g, ' '); const lo = t.toLowerCase();
    for (let at = lo.indexOf(q); at >= 0 && out.length < 50; at = lo.indexOf(q, at + q.length)) {
      const a = Math.max(0, at - 30);
      out.push(`<a data-go="${i}">…${esc(t.slice(a, at))}<mark>${esc(t.slice(at, at + q.length))}</mark>${esc(t.slice(at + q.length, at + q.length + 40))}…<span>${i + 1}</span></a>`);
    }
  });
  $('findRes').innerHTML = out.join('') || '<p class="muted">Nothing found.</p>';
}
function togglePanel(on = !$('navPanel').classList.contains('open')) {
  $('navPanel').classList.toggle('open', on);
  if (on) { $('setPop').classList.add('hidden'); fillPanel(); }
}
$('navBtn').onclick = () => togglePanel();
$('navClose').onclick = () => togglePanel(false);
$('findIn').oninput = find;
$('navPanel').addEventListener('click', async (e) => {
  const a = e.target.closest('[data-go]'); if (!a) return;
  if (editing) return toast('Finish editing first (📖 Done).');
  if (isPhone()) togglePanel(false);
  await goToPage(+a.dataset.go);
});

// ---------- reading settings ----------
const prefs = Object.assign({ fs: 1, theme: 'paper', sound: true }, store('lore-read', {}));
function applyPrefs() {
  document.documentElement.style.setProperty('--read-fs', prefs.fs);
  document.body.classList.remove('theme-sepia', 'theme-dark');
  if (prefs.theme !== 'paper') document.body.classList.add('theme-' + prefs.theme);
  $('fsRange').value = prefs.fs; $('sndChk').checked = prefs.sound;
  document.querySelectorAll('#setPop [data-theme]').forEach((b) => b.classList.toggle('on', b.dataset.theme === prefs.theme));
  keep('lore-read', prefs);
}
$('setBtn').onclick = () => { $('setPop').classList.toggle('hidden'); togglePanel(false); };
$('fsRange').oninput = () => { prefs.fs = +$('fsRange').value; applyPrefs(); };
$('sndChk').onchange = () => { prefs.sound = $('sndChk').checked; applyPrefs(); if (prefs.sound) rustle(); };
document.querySelectorAll('#setPop [data-theme]').forEach((b) => (b.onclick = () => { prefs.theme = b.dataset.theme; applyPrefs(); }));
applyPrefs();

// soft paper rustle, synthesised (no sound files needed)
let actx;
function rustle() {
  if (!prefs.sound) return;
  try {
    actx = actx || new AudioContext();
    const len = actx.sampleRate * 0.4, buf = actx.createBuffer(1, len, actx.sampleRate), d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) { const t = i / len; d[i] = (Math.random() * 2 - 1) * Math.sin(Math.PI * t) ** 2 * (0.6 + 0.4 * Math.sin(t * 40)); }
    const src = actx.createBufferSource(), f = actx.createBiquadFilter(), g = actx.createGain();
    f.type = 'bandpass'; f.frequency.value = 2400; f.Q.value = 0.7; g.gain.value = 0.18;
    src.buffer = buf; src.connect(f).connect(g).connect(actx.destination); src.start();
  } catch { /* audio unavailable */ }
}

// ---------- export ----------
const fileName = (ext) => (current.title || 'book').replace(/[\\/:*?"<>|]+/g, '').trim() + '.' + ext;
$('pdfBtn').onclick = () => {
  const w = open('', '_blank'); if (!w) return toast('Allow pop-ups to export PDF.');
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(current.title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Cinzel:wght@500;700&family=EB+Garamond:ital@0;1&display=swap" rel="stylesheet">
<style>@page{size:A5;margin:18mm 16mm}body{font-family:'EB Garamond',Georgia,serif;font-size:12pt;line-height:1.5;color:#222}
h1,h2,h3{font-family:Cinzel,serif}section{break-after:page}.title{text-align:center;padding-top:30%}
.title .e{font-size:40pt;color:#8a6420}blockquote{border-left:2px solid #8a6420;padding-left:10px;font-style:italic}
.dropcap::first-letter{float:left;font-family:Cinzel;font-size:3.2em;line-height:.85;padding:3px 6px 0 0;color:#7a2e2e}</style></head><body>
<section class="title"><h1>${esc(current.title)}</h1><p><i>by ${esc(current.author)}</i></p><p class="e">${esc(current.emblem)}</p></section>
${pages.map((p) => `<section>${sanitize(p)}</section>`).join('')}
<script>document.fonts.ready.then(()=>setTimeout(()=>print(),300))<\/script></body></html>`);
  w.document.close();
  toast('Choose “Save as PDF” in the print window.');
};

$('epubBtn').onclick = async () => {
  toast('Building EPUB…');
  if (!window.JSZip) await new Promise((ok, bad) => { const s = document.createElement('script'); s.src = 'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js'; s.onload = ok; s.onerror = bad; document.head.appendChild(s); })
    .catch(() => null);
  if (!window.JSZip) return toast('Could not load the EPUB builder (offline?).');
  const xml = (s) => esc(s);
  const xhtml = (html) => { const d = document.createElement('div'); d.innerHTML = sanitize(html); return [...d.childNodes].map((n) => new XMLSerializer().serializeToString(n)).join(''); };
  const doc = (title, body) => `<?xml version="1.0" encoding="utf-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><title>${xml(title)}</title><link rel="stylesheet" href="style.css"/></head><body>${body}</body></html>`;
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', '<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>');
  zip.file('OEBPS/style.css', 'body{font-family:serif;line-height:1.5}h1,h2,h3{text-align:center}.title{text-align:center;margin-top:30%}blockquote{font-style:italic;margin-left:1em}.dropcap::first-letter{font-size:2.6em;float:left;line-height:.9;padding-right:4px}');
  zip.file('OEBPS/title.xhtml', doc(current.title, `<div class="title"><h1>${xml(current.title)}</h1><p><i>by ${xml(current.author)}</i></p><p>${xml(current.emblem)}</p></div>`));
  const items = [], nav = [];
  pages.forEach((p, i) => {
    zip.file(`OEBPS/p${i + 1}.xhtml`, doc(`${current.title} — ${i + 1}`, xhtml(p)));
    items.push(`p${i + 1}`);
    const h = textOf(p).querySelector('h2,h3');
    if (h && h.textContent.trim()) nav.push(`<li><a href="p${i + 1}.xhtml">${xml(h.textContent.trim())}</a></li>`);
  });
  if (!nav.length) nav.push('<li><a href="p1.xhtml">Begin</a></li>');
  zip.file('OEBPS/nav.xhtml', doc('Contents', `<nav epub:type="toc"><h1>Contents</h1><ol>${nav.join('')}</ol></nav>`));
  const id = 'urn:uuid:' + (current.id || crypto.randomUUID());
  zip.file('OEBPS/content.opf', `<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bid"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="bid">${id}</dc:identifier><dc:title>${xml(current.title)}</dc:title><dc:creator>${xml(current.author)}</dc:creator><dc:language>en</dc:language>
<meta property="dcterms:modified">${new Date().toISOString().replace(/\.\d+Z$/, 'Z')}</meta></metadata><manifest>
<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="css" href="style.css" media-type="text/css"/><item id="title" href="title.xhtml" media-type="application/xhtml+xml"/>
${items.map((x) => `<item id="${x}" href="${x}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest>
<spine><itemref idref="title"/>${items.map((x) => `<itemref idref="${x}"/>`).join('')}</spine></package>`);
  const blob = await zip.generateAsync({ type: 'blob', mimeType: 'application/epub+zip' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fileName('epub'); a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  toast('EPUB saved ✦');
};

// ---------- version history ----------
$('histBtn').onclick = async () => {
  if (!current?.id) return toast('This book has not been published yet.');
  const { data, error } = await db.from('book_versions').select('id,title,saved_at').eq('book_id', current.id).order('saved_at', { ascending: false }).limit(40);
  if (error) return toast(/book_versions/.test(error.message) ? 'Run supabase/library-extras.sql first to enable history.' : 'Error: ' + error.message);
  $('histList').innerHTML = data.length
    ? data.map((v) => `<div class="hrow"><span>${new Date(v.saved_at).toLocaleString()}<i>${esc(v.title)}</i></span><button type="button" class="btn" data-v="${v.id}">Restore</button></div>`).join('')
    : '<p class="muted">No earlier versions yet — one is kept every time you publish changes.</p>';
  $('histDlg').showModal();
};
$('histList').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-v]'); if (!b) return;
  const { data, error } = await db.from('book_versions').select('content').eq('id', b.dataset.v).single();
  if (error) return toast('Error: ' + error.message);
  $('histDlg').close(); togglePanel(false);
  pages = await parsePages(sanitize(data.content));
  setEditing(true); buildBook(current, Math.min(spread, spreadFor(pages.length)));
  await showPage(0);
  toast('Old version loaded — press Publish… to keep it, or Close to discard.');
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
