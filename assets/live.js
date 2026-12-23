// The page of the public: enter a DJ's room, look for a track, ask for it. Only the identifier of the
// track chosen is sent: the server reads its exact name.
(() => {
  const FR = (navigator.language || 'fr').toLowerCase().startsWith('fr');
  const T = FR ? {
    title: 'Demander un morceau', enter: 'Entre le salon et le mot de passe affichés par le DJ, ou scanne son code.', room: 'Salon', password: 'Mot de passe', go: 'Entrer',
    none: 'Pas de session en cours', noneText: 'Le DJ n’a pas lancé les demandes. Garde cette page ouverte : elle s’ouvrira toute seule.', other: 'Entrer dans un autre salon', loading: 'Connexion…', lost: 'Connexion perdue, nouvel essai…', soon: 'Les demandes ne sont pas encore ouvertes sur ce site.',
    search: 'Titre, artiste… (à peu près suffit)', results: 'Résultats', nothing: 'Rien trouvé. Essaie avec le nom de l’artiste.', ask: 'Demander', asked: 'Demandé', list: 'Déjà demandés', empty: 'Personne n’a encore rien demandé. À toi !', played: 'joué', vote: 'Voter pour', sent: 'Envoyé au DJ !', already: 'Déjà demandé : ton vote est ajouté.',
    foot: 'Rien de personnel n’est envoyé au DJ. ', privacy: 'Confidentialité',
    e: { password: 'Mot de passe incorrect.', wait: 'Trop d’essais. Réessaie dans 10 minutes.', full: 'Le salon est plein.', slow: 'Doucement : attends quelques secondes.', many: 'Tu as déjà 5 demandes en attente.', fulllist: 'La liste du DJ est pleine.', track: 'Ce morceau n’a pas pu être lu. Essaie un autre résultat.', blocked: 'Le DJ ne prend plus tes demandes.', bad: 'Impossible d’entrer.' },
  } : {
    title: 'Request a track', enter: 'Type the room and the password the DJ shows, or scan the code.', room: 'Room', password: 'Password', go: 'Enter',
    none: 'No session running', noneText: 'The DJ has not started the requests. Keep this page open: it will open by itself.', other: 'Enter another room', loading: 'Connecting…', lost: 'Connection lost, trying again…', soon: 'Requests are not open on this site yet.',
    search: 'Title, artist… (roughly is fine)', results: 'Results', nothing: 'Nothing found. Try with the name of the artist.', ask: 'Request', asked: 'Requested', list: 'Already requested', empty: 'Nobody has asked for anything yet. Your turn!', played: 'played', vote: 'Vote for', sent: 'Sent to the DJ!', already: 'Already requested: your vote is added.',
    foot: 'Nothing personal is sent to the DJ. ', privacy: 'Privacy',
    e: { password: 'Wrong password.', wait: 'Too many tries. Try again in 10 minutes.', full: 'The room is full.', slow: 'Easy: wait a few seconds.', many: 'You already have 5 requests waiting.', fulllist: 'The DJ’s list is full.', track: 'This track could not be read. Try another result.', blocked: 'The DJ no longer takes your requests.', bad: 'Could not enter.' },
  };
  document.documentElement.lang = FR ? 'fr' : 'en'; document.title = `${T.title} — Reboxed`;
  const $ = (id) => document.getElementById(id); const main = $('main');
  const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter((k) => k !== null)); return n; };
  const keep = (k, v) => { try { if (v !== undefined) localStorage.setItem(k, v); return localStorage.getItem(k); } catch { return null; } };
  const me = keep('live.me') || keep('live.me', crypto.randomUUID()) || crypto.randomUUID();
  $('foot').append(T.foot, el('a', { href: 'confidentialite.html', textContent: T.privacy }));

  let server = ''; let ws = null; let room = ''; let password = ''; let list = []; let found = []; let tries = 0; let inside = false; let timer = 0; let query = ''; let beat = 0;
  const sent = new Set();
  const plain = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[([](feat|ft|with|avec|radio|original|album|single|remaster)[^)\]]*[)\]]/g, '').replace(/[^\p{L}\p{N}]+/gu, '');
  const same = (t) => `${plain(String(t.artist).split(/,|&/)[0])}|${plain(t.title)}`;
  const say = (text) => { $('say')?.remove(); const n = el('div', { id: 'say', role: 'status', textContent: text }); document.body.append(n); setTimeout(() => n.remove(), 3500); };
  const send = (m) => { if (ws?.readyState === 1) ws.send(JSON.stringify(m)); };

  function form(error = '') {
    inside = false; $('who').textContent = '';
    const r = el('input', { className: 'up', value: room, maxLength: 6, autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, required: true }); const p = el('input', { className: 'up', value: password, maxLength: 20, autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, required: true });
    main.replaceChildren(el('h1', { textContent: T.title }), el('p', { textContent: error || T.enter, role: error ? 'alert' : '' }), el('form', { onsubmit: (e) => { e.preventDefault(); room = r.value.trim().toUpperCase(); password = p.value.trim(); history.replaceState(null, '', `#${room}.${password}`); tries = 0; connect(); } },
      el('label', {}, T.room, r), el('label', {}, T.password, p), el('button', { className: 'go', textContent: T.go })));
    (r.value ? p : r).focus();
  }
  const note = (title, text = '', other = true) => { inside = false; $('who').textContent = ''; main.replaceChildren(el('div', { className: 'none' }, el('h1', { textContent: title }), el('p', { textContent: text }), other ? el('button', { className: 'act', textContent: T.other, onclick: () => { drop(); room = ''; password = ''; history.replaceState(null, '', location.pathname + location.search); form(); } }) : null)); };
  const drop = () => { clearTimeout(timer); clearInterval(beat); const w = ws; ws = null; w?.close(); };

  function connect() {
    if (!/^[A-HJ-NP-Z2-9]{6}$/.test(room)) { form(T.e.bad); return; }
    drop(); if (!inside) note(T.loading, '', false);
    const w = new WebSocket(`${server.replace(/^http/, 'ws')}/room/${room}`); ws = w;
    w.onopen = () => { tries = 0; send({ t: 'join', password, id: me }); beat = setInterval(() => w.readyState === 1 && w.send('ping'), 30000); };
    w.onclose = () => { if (ws !== w) return; clearInterval(beat); if (inside) say(T.lost); else note(T.lost); timer = setTimeout(connect, Math.min(15000, 1000 * 2 ** tries++)); };
    w.onmessage = (e) => { if (ws === w && e.data !== 'pong') hear(JSON.parse(e.data)); };
  }

  function hear(m) {
    if (m.t === 'closed') { note(T.none, T.noneText); sent.clear(); }
    else if (m.t === 'open') send({ t: 'join', password, id: me });
    else if (m.t === 'room') { list = m.list; if (!inside) enter(); $('who').textContent = m.name; paint(); }
    else if (m.t === 'item') { const i = list.findIndex((x) => x.key === m.item.key); if (i < 0) list.push(m.item); else list[i] = m.item; paint(); }
    else if (m.t === 'gone') { list = list.filter((x) => !m.keys.includes(x.key)); paint(); }
    else if (m.t === 'sent') { say(m.already ? T.already : T.sent); paint(); }
    else if (m.t === 'error') { if (['password', 'wait', 'full', 'bad'].includes(m.code) && !inside) { drop(); form(T.e[m.code]); } else { sent.clear(); say(T.e[m.code] ?? T.e.bad); results(); } }
  }

  function enter() {
    inside = true;
    const input = el('input', { type: 'search', placeholder: T.search, ariaLabel: T.search, enterKeyHint: 'search', autocomplete: 'off', value: query }); let wait = 0; let more = 0;
    input.oninput = () => { query = input.value.trim(); clearTimeout(wait); clearTimeout(more); if (query.length < 2) { found = []; results(); return; } wait = setTimeout(() => look(query, false), 350); more = setTimeout(() => look(query, true), 1000); };
    main.replaceChildren(el('h1', { textContent: T.title }), input, el('section', { id: 'found' }), el('section', { id: 'list' })); results();
  }

  // Deezer through the server, Apple Music straight from the phone (it has a limit for each address): each finds what the other misses
  const got = { q: '', deezer: null, apple: null };
  async function look(q, apple) {
    if (got.q !== q) Object.assign(got, { q, deezer: null, apple: null });
    try {
      if (!apple) { const r = await fetch(`${server}/search?q=${encodeURIComponent(q)}`); if (got.q === q) got.deezer = r.ok ? await r.json() : []; } else {
        const c = (navigator.language.split('-')[1] || (FR ? 'FR' : 'US')).toUpperCase(); const r = await fetch(`https://itunes.apple.com/search?media=music&entity=song&limit=10&country=${/^[A-Z]{2}$/.test(c) ? c : 'US'}&term=${encodeURIComponent(q)}`);
        const list2 = ((await r.json()).results ?? []).map((t) => ({ source: 'apple', id: String(t.trackId), title: t.trackName, artist: t.artistName, cover: (t.artworkUrl100 ?? '').replace('100x100', '200x200') })); if (got.q === q) got.apple = list2;
      }
    } catch { if (got.q === q) got[apple ? 'apple' : 'deezer'] ??= []; }
    if (q !== query || got.q !== q) return;
    const a = got.deezer ?? []; const b = got.apple ?? []; const seen = new Set(); found = [];
    for (let i = 0; i < Math.max(a.length, b.length); i++) for (const t of [a[i], b[i]]) { if (!t) continue; const k = same(t); if (!seen.has(k)) { seen.add(k); found.push(t); } }
    results(got.deezer && got.apple);
  }

  const row = (t, action, cls = '') => el('div', { className: `row ${cls}` }, /^https:\/\/[a-z0-9.-]+\.(dzcdn\.net|mzstatic\.com)\//.test(t.cover) ? el('img', { src: t.cover, alt: '', loading: 'lazy' }) : el('span', { className: 'nopic' }), el('div', {}, el('b', { textContent: t.title }), el('small', { textContent: t.artist })), action);
  function results(done = false) {
    const box = $('found'); if (!box) return;
    if (!found.length) { box.replaceChildren(...(done && query ? [el('p', { textContent: T.nothing })] : [])); return; }
    const asked = new Set(list.filter((i) => i.mine).map(same));
    box.replaceChildren(el('h2', { textContent: T.results }), ...found.slice(0, 14).map((t) => { const off = asked.has(same(t)) || sent.has(t.source + t.id); return row(t, el('button', { className: `act${off ? '' : ' on'}`, disabled: off, textContent: off ? T.asked : T.ask, onclick: () => { sent.add(t.source + t.id); send({ t: 'suggest', source: t.source, id: t.id }); results(); } })); }));
  }
  function paint() {
    const box = $('list'); if (!box) return;
    const all = [...list].sort((a, b) => (a.status === 'played') - (b.status === 'played') || b.votes - a.votes || a.at - b.at);
    box.replaceChildren(el('h2', { textContent: T.list }), ...(all.length ? all.map((i) => row(i, i.status === 'played' ? el('small', { textContent: T.played }) : el('button', { className: `act${i.mine ? ' on' : ''}`, ariaPressed: String(!!i.mine), ariaLabel: `${T.vote} ${i.title}`, textContent: `▲ ${i.votes}`, onclick: () => send({ t: 'vote', key: i.key }) }), i.status === 'played' ? 'played' : '')) : [el('p', { textContent: T.empty })]));
    results(got.deezer && got.apple);
  }

  (async () => {
    const test = /^(127\.0\.0\.1|localhost)$/.test(location.hostname) && new URLSearchParams(location.search).get('server');
    try { server = test || (await (await fetch(`app-config.json?t=${Date.now()}`)).json()).roomsUrl || ''; } catch { server = ''; }
    const m = /^#([A-Za-z0-9]{6})\.([A-Za-z0-9]{4,20})$/.exec(location.hash); if (m) { room = m[1].toUpperCase(); password = m[2]; }
    if (!server) { note(T.none, T.soon, false); return; }
    if (m) connect(); else form();
  })();
})();
