// Admin page. Sign in: a GitHub token that can only read and write the PRIVATE repository of the
// Gantt, kept on this device encrypted by your password (PBKDF2 + AES-GCM, never stored in clear).
// Then the Gantt: read from that repository and saved back to it through the GitHub API (each save is
// a commit, so its history stays). Nothing private is in this public site.
(() => {
  // never inside another site's frame
  if (window.top !== window.self) { document.documentElement.textContent = ''; return; }

  const STORE = { owner: 'Vlocky1', repo: 'reboxed-roadmap', path: 'roadmap.json', branch: 'main' };
  const API = 'https://api.github.com';
  const SEALED = 'rbx-admin-v1'; // the token, encrypted: {v, salt, iv, ct}; in clear only in memory, while the page is open
  const ITERATIONS = 600000;
  const $ = (id) => document.getElementById(id);
  const te = new TextEncoder(); const td = new TextDecoder();
  const b64 = (bytes) => { let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = (s) => Uint8Array.from(atob(String(s).replace(/\s+/g, '')), (c) => c.charCodeAt(0));

  // ---------- the token, sealed with the password on this device ----------
  async function keyFrom(password, salt) {
    const base = await crypto.subtle.importKey('raw', te.encode(password), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function seal(tok, password) {
    const salt = crypto.getRandomValues(new Uint8Array(16)); const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFrom(password, salt), te.encode(tok)));
    localStorage.setItem(SEALED, JSON.stringify({ v: 1, salt: b64(salt), iv: b64(iv), ct: b64(ct) }));
  }
  async function unseal(password) {
    const s = JSON.parse(localStorage.getItem(SEALED) ?? 'null');
    if (!s?.ct) throw new Error('no token on this device');
    return td.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(s.iv) }, await keyFrom(password, unb64(s.salt)), unb64(s.ct)));
  }

  // ---------- GitHub: the private repository ----------
  let token = null;
  async function gh(path, opts = {}) {
    let res;
    try {
      res = await fetch(`${API}${path}`, { cache: 'no-store', ...opts, headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, ...(opts.body ? { 'Content-Type': 'application/json' } : {}) } });
    } catch { throw Object.assign(new Error('Pas de connexion à GitHub.'), { status: 0 }); }
    if (!res.ok) {
      let detail = ''; try { detail = (await res.json()).message ?? ''; } catch { /* no body */ }
      throw Object.assign(new Error(`GitHub ${res.status} ${detail}`.trim()), { status: res.status });
    }
    return res.json();
  }
  const fileUrl = () => `/repos/${STORE.owner}/${STORE.repo}/contents/${STORE.path}`;
  async function pull() {
    const f = await gh(`${fileUrl()}?ref=${STORE.branch}`);
    if (!f.content) throw new Error('Fichier du Gantt illisible (trop gros ?)');
    const data = JSON.parse(td.decode(unb64(f.content)));
    if (!Array.isArray(data?.items) || !Array.isArray(data?.lanes)) throw new Error('Fichier du Gantt invalide');
    return { data, sha: f.sha };
  }
  async function push(data, baseSha, message) {
    const body = { message, content: b64(te.encode(`${JSON.stringify(data, null, 1)}\n`)), sha: baseSha, branch: STORE.branch };
    return (await gh(fileUrl(), { method: 'PUT', body: JSON.stringify(body) })).content.sha;
  }
  const signInError = (e) => (e.status === 401 ? 'Jeton refusé par GitHub (faux ou expiré) : crée-en un nouveau.'
    : e.status === 403 || e.status === 404 ? `Ce jeton n'a pas accès au dépôt privé ${STORE.owner}/${STORE.repo} (Contents : Read and write).`
      : e.message);

  // ---------- sign in ----------
  const err = (t) => { $('err').textContent = t ?? ''; $('err').classList.remove('busy'); };
  const busy = (t) => { $('err').textContent = t; $('err').classList.add('busy'); };
  function showForms() {
    const sealed = !!localStorage.getItem(SEALED);
    $('fPass').hidden = !sealed; $('fSetup').hidden = sealed; $('backToPass').hidden = !sealed;
    (sealed ? $('pass') : $('tok')).focus();
  }
  async function open(tok) {
    token = tok;
    const { data, sha } = await pull(); // refused when the token cannot read the private repository
    $('login').hidden = true; $('app').hidden = false;
    startGantt(data, sha);
  }
  $('fPass').addEventListener('submit', async (e) => {
    e.preventDefault();
    busy('Connexion…');
    let tok;
    try { tok = await unseal($('pass').value); } catch { err('Mot de passe incorrect.'); $('pass').select(); return; }
    try { await open(tok); } catch (x) { token = null; err(signInError(x)); }
  });
  $('fSetup').addEventListener('submit', async (e) => {
    e.preventDefault();
    const tok = $('tok').value.trim(); const p1 = $('p1').value; const p2 = $('p2').value;
    if (!/^(github_pat_|ghp_|gho_)[\w]{20,}$/.test(tok)) { err('Ce n\'est pas un jeton GitHub (il commence par github_pat_).'); return; }
    if (p1.length < 10) { err('Mot de passe : 10 caractères au moins.'); return; }
    if (p1 !== p2) { err('Les deux mots de passe ne sont pas pareils.'); return; }
    busy('Vérification du jeton…');
    try { await open(tok); } catch (x) { token = null; err(signInError(x)); return; }
    try { await seal(tok, p1); } catch { /* signed in for this tab anyway */ }
    $('tok').value = ''; $('p1').value = ''; $('p2').value = '';
  });
  $('newToken').addEventListener('click', () => { $('fPass').hidden = true; $('fSetup').hidden = false; $('backToPass').hidden = false; err(''); $('tok').focus(); });
  $('backToPass').addEventListener('click', () => { err(''); showForms(); });
  $('logout').addEventListener('click', () => { if (dirty && !confirm('Des modifications ne sont pas encore enregistrées. Se déconnecter quand même ?')) return; dirty = false; location.reload(); });
  $('forget').addEventListener('click', () => {
    if (!confirm('Effacer le jeton chiffré de cet appareil ? Il faudra recoller un jeton pour se reconnecter ici.')) return;
    localStorage.removeItem(SEALED); dirty = false; location.reload();
  });

  // ---------- the Gantt ----------
  const STATUS = {
    done: { label: 'Livré', c: 'var(--done)' },
    progress: { label: 'En cours', c: 'var(--progress)' },
    planned: { label: 'Prévu', c: 'var(--planned)' },
    idea: { label: 'Idée', c: 'var(--idea)' },
    blocked: { label: 'Bloqué', c: 'var(--blocked)' },
  };
  const st = (s) => STATUS[s] ?? STATUS.planned;
  const DAY = 86400000;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const col = (c) => (/^#[0-9a-f]{3,8}$/i.test(String(c ?? '')) ? c : '#4fd1ff');
  const day = (s) => (/^\d{4}-\d\d-\d\d$/.test(String(s ?? '')) ? s : null);
  const d2n = (s) => Math.round(Date.parse(`${day(s) ?? '2026-01-01'}T00:00:00Z`) / DAY);
  const n2d = (n) => new Date(n * DAY).toISOString().slice(0, 10);
  const todayN = d2n(new Date().toISOString().slice(0, 10));
  const fmt = (s) => new Date(`${day(s) ?? n2d(todayN)}T00:00:00Z`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', year: '2-digit', timeZone: 'UTC' });
  const clock = () => new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  let data = null; let sha = null;
  let ppd = 18; // pixels per day
  const filter = { status: new Set(Object.keys(STATUS)), key: false, q: '' };
  const shutGroups = new Set(JSON.parse(localStorage.getItem('roadmap-shut') ?? '[]'));
  let selected = null; let dirty = false; let edits = 0; let lastWhat = '';

  function range() {
    const xs = data.items.filter((i) => !i.undated).flatMap((i) => [d2n(i.start), d2n(i.end || i.start)]);
    const lo = Math.min(...xs, todayN) - 7; const hi = Math.max(...xs, todayN) + 21;
    const start = lo - ((new Date(lo * DAY).getUTCDay() + 6) % 7); // a Monday
    return { start, end: hi };
  }
  const visible = (i) => filter.status.has(i.status) && (!filter.key || i.key) && (!filter.q || `${i.title} ${i.version ?? ''} ${i.notes ?? ''}`.toLowerCase().includes(filter.q));

  // pack the bars of a lane into rows so none overlap (labels outside the bar count too)
  function pack(items) {
    const rows = [];
    for (const it of [...items].sort((a, b) => String(a.start).localeCompare(String(b.start)))) {
      const s = d2n(it.start); const e = d2n(it.end || it.start) + 1;
      const labelDays = Math.ceil((String(it.title).length * 6.6 + 24) / ppd);
      const reach = Math.max(e, s + labelDays);
      let r = rows.findIndex((end) => end <= s);
      if (r < 0) { rows.push(0); r = rows.length - 1; }
      rows[r] = reach + 1; it._row = r;
    }
    return Math.max(1, rows.length);
  }
  const laneName = (id) => data.lanes.find((l) => l.id === id)?.name ?? id;

  function render() {
    const { start, end } = range();
    const W = (end - start) * ppd;
    const rowH = 30;
    $('title').textContent = data.title ?? 'Reboxed';
    $('subtitle').textContent = `${data.subtitle ?? ''} · mis à jour le ${fmt(data.updated ?? n2d(todayN))}`;
    const count = (s) => data.items.filter((i) => i.status === s).length;
    const next = data.items.filter((i) => i.status !== 'done' && !i.undated && d2n(i.start) >= todayN).sort((a, b) => String(a.start).localeCompare(String(b.start)))[0];
    $('stats').innerHTML = Object.entries(STATUS).map(([k, s]) => `<div class="stat" style="--c:${s.c}"><b>${count(k)}</b><span>${s.label}</span></div>`).join('')
      + `<div class="stat" style="--c:#ffcf5c"><b>${data.items.filter((i) => i.key).length}</b><span>★ Points forts</span></div>`
      + (next ? `<div class="stat"><b style="font-size:14px">${esc(next.title)}</b><span>Prochain · ${fmt(next.start)}</span></div>` : '');
    $('chips').innerHTML = Object.entries(STATUS).map(([k, s]) => `<button class="chip ${filter.status.has(k) ? '' : 'off'}" data-s="${k}" style="--c:${s.c}"><i></i>${s.label}</button>`).join('');
    $('keyOnly').classList.toggle('primary', filter.key);
    let y = 54; const lanesHtml = ['<div class="head">Équipes</div>']; const rows = []; const bars = [];
    const groups = data.groups?.length ? data.groups : [{ id: '_', name: 'Équipes', color: '#4fd1ff' }];
    const gOf = (l) => (groups.some((g) => g.id === l.group) ? l.group : groups[0].id);
    for (const g of groups) {
      const gl = data.lanes.filter((l) => gOf(l) === g.id); const gIds = new Set(gl.map((l) => l.id));
      const gAll = data.items.filter((i) => gIds.has(i.lane)); const gDone = gAll.filter((i) => i.status === 'done').length;
      const shut = shutGroups.has(g.id);
      lanesHtml.push(`<div class="group${shut ? ' shut' : ''}" data-group="${esc(g.id)}" style="--g:${col(g.color)}" title="Cliquer pour replier / déplier"><i class="car">▼</i><div class="gt"><b>${esc(g.name)}</b><span>${gDone} / ${gAll.length} livrés · ${gl.length} équipe${gl.length > 1 ? 's' : ''}</span></div></div>`);
      rows.push(`<div class="gband" style="--g:${col(g.color)};top:${y}px"><b>${esc(g.name)}</b></div>`);
      y += 46;
      if (shut) continue;
      for (const lane of gl) {
        const items = data.items.filter((i) => i.lane === lane.id && visible(i) && !i.undated);
        const n = pack(items);
        const h = Math.max(n * rowH + 26, 70);
        const all = data.items.filter((i) => i.lane === lane.id);
        const done = all.filter((i) => i.status === 'done').length;
        const und = all.filter((i) => i.undated && i.status !== 'done').length;
        lanesHtml.push(`<div class="lane" data-lane="${esc(lane.id)}" style="--c:${col(lane.color)};height:${h}px" title="${esc(lane.desc ?? '')}"><b>${esc(lane.name)}</b><span>${done} / ${all.length} livrés${und ? ` · <span class="undated">${und} à dater</span>` : ''}</span><div class="bar"><i style="width:${all.length ? (done / all.length) * 100 : 0}%"></i></div></div>`);
        rows.push(`<div class="row${data.lanes.indexOf(lane) % 2 ? ' alt' : ''}" data-lane="${esc(lane.id)}" style="--c:${col(lane.color)};top:${y}px;height:${h}px"><span class="rtag">${esc(lane.name)}</span></div>`);
        for (const it of items) {
          const s = d2n(it.start); const e = d2n(it.end || it.start);
          const ms = !it.end || it.end === it.start ? it.kind === 'milestone' : false;
          const left = (s - start) * ppd; const width = Math.max(ppd, (e - s + 1) * ppd);
          const wide = width > String(it.title).length * 6.6 + 18;
          const prog = it.status === 'done' ? 100 : Math.max(0, Math.min(100, +it.progress || 0));
          bars.push(`<div class="item ${esc(it.status)}${it.key ? ' key' : ''}${ms ? ' milestone' : ''}${selected === it.id ? ' sel' : ''}" data-id="${esc(it.id)}" style="--s:${st(it.status).c};left:${left}px;top:${y + 21 + it._row * rowH}px;width:${ms ? 14 : width}px">
            <span class="h l"></span><span class="lbl">${wide && !ms ? esc(it.title) : ''}</span>${wide && !ms ? '' : `<span class="out">${esc(it.title)}</span>`}
            ${prog && !ms ? `<span class="prog" style="width:${prog}%"></span>` : ''}<span class="h r"></span></div>`);
        }
        y += h;
      }
    }
    $('lanes').innerHTML = lanesHtml.join('');
    const months = []; const weeks = []; const grid = [];
    for (let d = start; d < end; d++) {
      const dt = new Date(d * DAY);
      if (dt.getUTCDate() === 1 || d === start) {
        const next2 = Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 1) / DAY;
        months.push(`<div style="position:absolute;left:${(d - start) * ppd}px;width:${(Math.min(next2, end) - d) * ppd}px">${dt.toLocaleDateString('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</div>`);
        if (dt.getUTCDate() === 1) grid.push(`<div class="m" style="left:${(d - start) * ppd}px"></div>`);
      }
      if (dt.getUTCDay() === 1) {
        weeks.push(`<div style="left:${(d - start) * ppd}px">${ppd >= 8 ? dt.getUTCDate() : ''}</div>`);
        grid.push(`<div style="left:${(d - start) * ppd}px"></div>`);
      }
    }
    $('inner').style.width = `${W}px`; $('inner').style.height = `${y}px`;
    $('inner').innerHTML = `<div class="months">${months.join('')}</div><div class="weeks">${weeks.join('')}</div><div class="grid">${grid.join('')}</div>${rows.join('')}${bars.join('')}<div class="today" style="left:${(todayN - start) * ppd}px"><span>AUJOURD'HUI</span></div>`;
    $('inner').querySelectorAll('.grid').forEach((g) => { g.style.width = `${W}px`; });
    const line = (i) => `<tr data-id="${esc(i.id)}"><td class="d${i.undated ? ' undated' : ''}">${i.undated ? 'À dater' : fmt(i.start)}</td><td>${esc(i.title)}${i.version ? ` <span style="color:var(--dim)">${esc(i.version)}</span>` : ''}</td><td class="d">${esc(laneName(i.lane))}</td><td class="d"><span class="pill" style="--s:${st(i.status).c}">${st(i.status).label}</span></td></tr>`;
    $('todo').innerHTML = data.items.filter((i) => i.status !== 'done').sort((a, b) => (!!a.undated - !!b.undated) || String(a.start).localeCompare(String(b.start))).map(line).join('') || '<tr><td>Rien.</td></tr>';
    $('recent').innerHTML = data.items.filter((i) => i.status === 'done').sort((a, b) => String(b.end || b.start).localeCompare(String(a.end || a.start))).slice(0, 12).map(line).join('');
    $('dirty').textContent = dirty ? '● Non enregistré' : '';
  }

  // ---------- saving to GitHub (a few moments after the last change) ----------
  let saveTimer = null; let saving = null; let again = false; let conflict = false;
  function paintSave(text, cls = '') { const el = $('savestate'); el.textContent = text; el.className = `savestate ${cls}`; }
  function changed(what = '') {
    dirty = true; edits++; lastWhat = what || lastWhat; data.updated = n2d(todayN);
    render();
    clearTimeout(saveTimer); saveTimer = setTimeout(() => save(), 1200);
  }
  async function save() {
    clearTimeout(saveTimer);
    if (conflict || !dirty) return;
    if (saving) { again = true; return; }
    const upTo = edits;
    const out = { ...data, rev: (data.rev ?? 0) + 1 };
    const cleaned = JSON.parse(JSON.stringify(out, (k, v) => (k === '_row' ? undefined : v)));
    paintSave('Enregistrement…');
    saving = (async () => {
      try {
        sha = await push(cleaned, sha, `Gantt : ${lastWhat || 'mise à jour'}`.slice(0, 120));
        data.rev = cleaned.rev; lastWhat = '';
        if (edits === upTo) { dirty = false; $('dirty').textContent = ''; }
        paintSave(`● Enregistré · ${clock()}`, 'on');
      } catch (e) {
        if (e.status === 409 || e.status === 422) { conflict = true; showConflict(); paintSave('Modifié ailleurs', 'warn'); }
        else if (e.status === 401) paintSave('Jeton expiré : reconnecte-toi', 'warn');
        else { paintSave('Pas enregistré : nouvel essai dans 20 s', 'warn'); clearTimeout(saveTimer); saveTimer = setTimeout(() => save(), 20000); }
      } finally {
        saving = null;
        if (again) { again = false; if (dirty && !conflict) save(); }
      }
    })();
    return saving;
  }
  function showConflict() {
    $('banner').innerHTML = '<div class="banner"><span>Le Gantt a été modifié ailleurs (un autre appareil ou un autre onglet) depuis son ouverture ici. Tes dernières modifications sont encore dans cette page.</span><button id="bReload" class="primary">Reprendre la version en ligne</button><button id="bForce">Garder les miennes (écraser)</button></div>';
    $('bReload').onclick = async () => {
      try { const r = await pull(); data = r.data; sha = r.sha; conflict = false; dirty = false; $('banner').innerHTML = ''; closeDrawer(); paintSave(`● À jour · ${clock()}`, 'on'); render(); } catch (e) { paintSave(e.message, 'warn'); }
    };
    $('bForce').onclick = async () => {
      try { sha = (await pull()).sha; conflict = false; $('banner').innerHTML = ''; await save(); } catch (e) { paintSave(e.message, 'warn'); }
    };
  }
  // back on the page: take the online version if it changed and nothing here is waiting
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden || !data || dirty || saving || conflict || $('drawer').classList.contains('open')) return;
    try {
      const r = await pull();
      if (r.sha !== sha) { data = r.data; sha = r.sha; render(); paintSave(`● Mis à jour depuis GitHub · ${clock()}`, 'on'); }
    } catch { /* offline: try again next time */ }
  });

  // ---------- drawer (edit an item or a lane) ----------
  function openItem(id, preset = null) {
    const it = id ? data.items.find((i) => i.id === id) : null;
    const v = it ?? { id: `i${Date.now().toString(36)}`, lane: data.lanes[0]?.id, title: '', start: n2d(todayN), end: n2d(todayN + 7), status: 'planned', progress: 0, key: false, version: '', notes: '', ...(preset ?? {}) };
    selected = it ? it.id : null; render();
    $('dTitle').textContent = it ? 'Modifier' : 'Nouvel élément';
    $('form').innerHTML = `
      <label>Titre<input name="title" value="${esc(v.title)}" required></label>
      <label>Équipe<select name="lane">${data.lanes.map((l) => `<option value="${esc(l.id)}" ${l.id === v.lane ? 'selected' : ''}>${esc(l.name)}</option>`).join('')}</select></label>
      <div class="two"><label>Début<input type="date" name="start" value="${esc(day(v.start) ?? n2d(todayN))}"></label><label>Fin<input type="date" name="end" value="${esc(day(v.end) ?? day(v.start) ?? n2d(todayN))}"></label></div>
      <label>Durée (jours)<input type="number" name="days" min="1" max="999" value="${d2n(v.end || v.start) - d2n(v.start) + 1}"></label>
      <div class="two"><label>Statut<select name="status">${Object.entries(STATUS).map(([k, s]) => `<option value="${k}" ${k === v.status ? 'selected' : ''}>${s.label}</option>`).join('')}</select></label>
      <label>Version<input name="version" value="${esc(v.version ?? '')}" placeholder="1.53.0"></label></div>
      <label>Avancement <output id="pv">${Math.max(0, Math.min(100, +v.progress || 0))} %</output><input type="range" name="progress" min="0" max="100" step="5" value="${Math.max(0, Math.min(100, +v.progress || 0))}"></label>
      <label class="inline"><input type="checkbox" name="key" ${v.key ? 'checked' : ''}> ★ Point fort (innovant, à mettre en avant)</label>
      <label class="inline"><input type="checkbox" name="milestone" ${v.kind === 'milestone' ? 'checked' : ''}> Jalon (une date)</label>
      <label class="inline"><input type="checkbox" name="undated" ${v.undated ? 'checked' : ''}> Date pas encore fixée (pas sur la frise, « À dater » dans la liste)</label>
      <label>Notes<textarea name="notes">${esc(v.notes ?? '')}</textarea></label>`;
    $('dBtns').innerHTML = `<button class="primary" id="bApply">${it ? 'Appliquer' : 'Ajouter'}</button>${it ? '<button id="bDup">Dupliquer</button><button class="danger" id="bDel">Supprimer</button>' : ''}<span style="flex:1"></span><button id="bClose">Fermer</button>`;
    $('drawer').classList.add('open');
    const f = $('form');
    f.title.focus();
    f.progress.addEventListener('input', () => { $('pv').textContent = `${f.progress.value} %`; });
    const sync = () => { if (f.start.value && f.end.value) f.days.value = Math.max(1, d2n(f.end.value) - d2n(f.start.value) + 1); };
    f.start.addEventListener('input', () => { if (f.start.value && f.end.value < f.start.value) f.end.value = f.start.value; sync(); });
    f.end.addEventListener('input', sync);
    f.days.addEventListener('input', () => { const n = Math.max(1, +f.days.value || 1); if (f.start.value) f.end.value = n2d(d2n(f.start.value) + n - 1); });
    $('bApply').onclick = () => {
      if (!f.title.value.trim()) { f.title.focus(); return; }
      const nv = { ...v, title: f.title.value.trim(), lane: f.lane.value, start: f.start.value, end: f.end.value < f.start.value ? f.start.value : f.end.value, status: f.status.value, version: f.version.value.trim(), progress: +f.progress.value, key: f.key.checked, notes: f.notes.value };
      if (f.milestone.checked) nv.kind = 'milestone'; else delete nv.kind;
      if (f.undated.checked) nv.undated = true; else delete nv.undated;
      if (it) Object.assign(it, nv); else data.items.push(nv);
      selected = nv.id; changed(nv.title); openItem(nv.id);
    };
    if (it) {
      $('bDup').onclick = () => { const c = { ...it, id: `i${Date.now().toString(36)}`, title: `${it.title} (copie)` }; data.items.push(c); changed(c.title); openItem(c.id); };
      $('bDel').onclick = () => { if (!confirm(`Supprimer « ${it.title} » ?`)) return; data.items = data.items.filter((x) => x !== it); closeDrawer(); changed(`suppression de ${it.title}`); };
    }
    $('bClose').onclick = closeDrawer;
  }
  function openLane(id) {
    const l = id ? data.lanes.find((x) => x.id === id) : { id: `l${Date.now().toString(36)}`, name: '', color: '#4fd1ff', desc: '' };
    if (!l) return;
    $('dTitle').textContent = id ? 'Équipe' : 'Nouvelle équipe';
    $('form').innerHTML = `<label>Nom<input name="name" value="${esc(l.name)}"></label>${data.groups?.length ? `<label>Catégorie<select name="group">${data.groups.map((g) => `<option value="${esc(g.id)}" ${g.id === l.group ? 'selected' : ''}>${esc(g.name)}</option>`).join('')}</select></label>` : ''}<label>Couleur<input type="color" name="color" value="${col(l.color)}"></label><label>Description<textarea name="desc">${esc(l.desc ?? '')}</textarea></label>`;
    $('dBtns').innerHTML = `<button class="primary" id="bApply">${id ? 'Appliquer' : 'Ajouter'}</button>${id ? '<button id="bUp">↑</button><button id="bDown">↓</button><button class="danger" id="bDel">Supprimer</button>' : ''}<span style="flex:1"></span><button id="bClose">Fermer</button>`;
    $('drawer').classList.add('open');
    $('bApply').onclick = () => { const f = $('form'); Object.assign(l, { name: f.name.value.trim() || 'Équipe', color: f.color.value, desc: f.desc.value }); if (f.group) l.group = f.group.value; if (!id) data.lanes.push(l); changed(`équipe ${l.name}`); openLane(l.id); };
    if (id) {
      const move = (k) => { const i = data.lanes.indexOf(l); const j = i + k; if (j < 0 || j >= data.lanes.length) return; [data.lanes[i], data.lanes[j]] = [data.lanes[j], data.lanes[i]]; changed(`ordre des équipes`); };
      $('bUp').onclick = () => move(-1); $('bDown').onclick = () => move(1);
      $('bDel').onclick = () => { if (data.items.some((i) => i.lane === l.id)) { alert('Déplace ou supprime d\'abord ses éléments.'); return; } data.lanes = data.lanes.filter((x) => x !== l); closeDrawer(); changed(`suppression de l'équipe ${l.name}`); };
    }
    $('bClose').onclick = closeDrawer;
  }
  function closeDrawer() { $('drawer').classList.remove('open'); selected = null; if (data) render(); }

  // ---------- drag bars ----------
  let drag = null;
  $('inner').addEventListener('mousedown', (e) => {
    const bar = e.target.closest('.item'); if (!bar || e.button !== 0) return;
    const it = data.items.find((i) => i.id === bar.dataset.id); if (!it) return;
    const mode = e.target.classList.contains('l') ? 'l' : e.target.classList.contains('r') ? 'r' : 'move';
    drag = { it, mode, x: e.clientX, s: d2n(it.start), e: d2n(it.end || it.start), moved: false };
    document.body.classList.add(mode === 'move' ? 'moving' : 'resizing');
    e.preventDefault();
  });
  // double-click on an empty spot of a lane: a new item there, that day
  $('inner').addEventListener('dblclick', (e) => {
    if (e.target.closest('.item')) return;
    const row = e.target.closest('.row'); if (!row) return;
    const r = $('inner').getBoundingClientRect(); const { start } = range();
    const d = n2d(start + Math.floor((e.clientX - r.left) / ppd));
    openItem(null, { lane: row.dataset.lane, start: d, end: d });
  });
  window.addEventListener('mousemove', (e) => {
    if (!data) return;
    const tip = $('tip');
    if (drag) {
      const dd = Math.round((e.clientX - drag.x) / ppd);
      if (dd) drag.moved = true;
      if (!drag.moved) return;
      const { it } = drag;
      if (drag.mode === 'move') { it.start = n2d(drag.s + dd); it.end = n2d(drag.e + dd); }
      else if (drag.mode === 'l') it.start = n2d(Math.min(drag.e, drag.s + dd));
      else it.end = n2d(Math.max(drag.s, drag.e + dd));
      const days = d2n(it.end) - d2n(it.start) + 1;
      tip.style.display = 'block'; tip.innerHTML = `<b>${esc(it.title)}</b><span>${fmt(it.start)} → ${fmt(it.end)} · ${days} jour${days > 1 ? 's' : ''}</span>`;
      tip.style.left = `${e.clientX + 14}px`; tip.style.top = `${e.clientY + 14}px`;
      render();
      const { start } = range();
      const hl = document.createElement('div'); hl.className = 'dayhl';
      hl.style.left = `${(d2n(it.start) - start) * ppd}px`; hl.style.width = `${days * ppd}px`;
      $('inner').append(hl);
      return;
    }
    const bar = e.target.closest?.('.item');
    const it = bar && data.items.find((i) => i.id === bar.dataset.id);
    if (it) {
      tip.style.display = 'block';
      tip.innerHTML = `<b>${esc(it.title)}</b><span>${esc(laneName(it.lane))} · ${st(it.status).label}${it.version ? ` · ${esc(it.version)}` : ''}<br>${fmt(it.start)}${it.end && it.end !== it.start ? ` → ${fmt(it.end)}` : ''}</span>${it.notes ? `<div style="margin-top:5px">${esc(String(it.notes).slice(0, 260))}</div>` : ''}`;
      tip.style.left = `${Math.min(e.clientX + 14, innerWidth - 350)}px`; tip.style.top = `${e.clientY + 14}px`;
    } else tip.style.display = 'none';
  });
  window.addEventListener('mouseup', () => {
    if (!drag) return;
    const d = drag; drag = null; $('tip').style.display = 'none';
    document.body.classList.remove('moving', 'resizing');
    if (d.moved) changed(`dates de ${d.it.title}`); else openItem(d.it.id);
  });

  // ---------- toolbar ----------
  document.addEventListener('click', (e) => {
    if (!data || $('app').hidden) return;
    const chip = e.target.closest('#chips .chip');
    if (chip) { const s = chip.dataset.s; if (filter.status.has(s)) filter.status.delete(s); else filter.status.add(s); render(); }
    const grp = e.target.closest('.group');
    if (grp) { const g = grp.dataset.group; if (shutGroups.has(g)) shutGroups.delete(g); else shutGroups.add(g); localStorage.setItem('roadmap-shut', JSON.stringify([...shutGroups])); render(); }
    const lane = e.target.closest('.lane');
    if (lane) openLane(lane.dataset.lane);
    const tr = e.target.closest('tr[data-id]');
    if (tr) { openItem(tr.dataset.id); scrollToItem(tr.dataset.id); }
  });
  $('keyOnly').onclick = () => { filter.key = !filter.key; render(); };
  $('search').oninput = (e) => { filter.q = e.target.value.trim().toLowerCase(); render(); };
  const zoom = (k) => { const tl = $('timeline'); const mid = (tl.scrollLeft + tl.clientWidth / 2) / ppd; ppd = Math.max(2, Math.min(60, ppd * k)); render(); tl.scrollLeft = mid * ppd - tl.clientWidth / 2; };
  $('zoomIn').onclick = () => zoom(1.4); $('zoomOut').onclick = () => zoom(1 / 1.4);
  $('fit').onclick = () => { const { start, end } = range(); ppd = Math.max(2, $('timeline').clientWidth / (end - start)); render(); $('timeline').scrollLeft = 0; };
  const toToday = () => { const { start } = range(); $('timeline').scrollLeft = (todayN - start) * ppd - $('timeline').clientWidth * 0.6; };
  $('goToday').onclick = toToday;
  function scrollToItem(id) { const it = data.items.find((i) => i.id === id); if (!it) return; const { start } = range(); $('timeline').scrollLeft = (d2n(it.start) - start) * ppd - 200; }
  $('addItem').onclick = () => openItem(null);
  $('addLane').onclick = () => openLane(null);
  $('save').onclick = () => { if (conflict) showConflict(); else if (dirty) save(); else paintSave(`● À jour · ${clock()}`, 'on'); };
  $('timeline').addEventListener('wheel', (e) => { if (e.ctrlKey) { e.preventDefault(); zoom(e.deltaY < 0 ? 1.15 : 1 / 1.15); } }, { passive: false });
  $('exportJson').onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(data, (k, v) => (k === '_row' ? undefined : v), 1)], { type: 'application/json' })); a.download = 'reboxed-roadmap.json'; a.click(); };
  window.addEventListener('keydown', (e) => {
    if (!data) return;
    if (e.ctrlKey && e.key.toLowerCase() === 's') { e.preventDefault(); $('save').click(); }
    if (e.key === 'Escape') closeDrawer();
  });
  window.addEventListener('beforeunload', (e) => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

  function startGantt(d, s) {
    data = d; sha = s; dirty = false; conflict = false;
    paintSave(`● En ligne · ${clock()}`, 'on');
    render();
    requestAnimationFrame(toToday);
  }

  showForms();
})();
