// Homepage song vote: three Bunny videos, one vote per browser, changeable until voting closes.
// Settings: /data/song-vote.json. The section stays hidden until every version has a video link.
(() => {
  const section = document.getElementById('song-vote');
  if (!section) return;
  const local = ['localhost', '127.0.0.1'].includes(location.hostname);
  const endpoint = local ? '/api/song-vote' : 'https://imhighoncrackandihaveagun-site.vercel.app/api/song-vote';
  const list = section.querySelector('.svList');
  const status = section.querySelector('.svStatus');
  const rule = section.querySelector('.svRule');
  const tally = section.querySelector('.svTally');
  const played = new Set();
  const cards = new Map();
  let poll = {}, playing = null, choice = null, open = true, busy = false;

  // Accepts any Bunny Stream link that contains library/video-id.
  function parse(link) {
    const m = String(link || '').match(/(\d{3,})\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
    return m && { library: m[1], id: m[2] };
  }
  let token = '';
  function voter() {
    if (token) return token;
    try { token = localStorage.getItem('iho_song_vote') || ''; } catch {}
    if (!/^[0-9a-f]{32}$/.test(token)) {
      token = [...crypto.getRandomValues(new Uint8Array(16))].map(b => b.toString(16).padStart(2, '0')).join('');
      try { localStorage.setItem('iho_song_vote', token); } catch {}
    }
    return token;
  }
  async function call(body) {
    const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ voter: voter(), ...body }) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(data.message || "Voting isn't working right now. Try again in a minute."), { code: data.error });
    return data;
  }
  function el(tag, cls, text) {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text) node.textContent = text;
    return node;
  }
  // The message appears in the card that was tapped, so phones never lose it off screen.
  function say(id, text) {
    const { root } = cards.get(id);
    if (status.parentNode !== root) root.append(status);
    status.textContent = text;
  }
  function stop() {
    if (!playing) return;
    const card = cards.get(playing);
    card.screen.replaceChildren(card.poster);
    playing = null;
  }
  function play(id) {
    stop();
    const { screen, video, version } = cards.get(id);
    const frame = el('iframe');
    frame.title = `${poll.title}, ${version.label}`;
    frame.allow = 'autoplay; fullscreen; picture-in-picture; encrypted-media';
    frame.allowFullscreen = true;
    frame.src = `https://player.mediadelivery.net/embed/${video.library}/${video.id}?autoplay=true&loop=false&muted=false&preload=true&responsive=true`;
    screen.replaceChildren(frame);
    frame.focus();
    playing = id; played.add(id);
    paint();
  }
  function paint(counts) {
    const total = counts ? Object.values(counts).reduce((a, b) => a + b, 0) : 0;
    if (!open && !total) counts = null; // nothing to report once voting is over
    if (counts) tally.textContent = `${total} ${total === 1 ? 'vote' : 'votes'} counted ${open ? 'so far' : 'in total'}.`;
    for (const [id, card] of cards) {
      const mine = choice === id;
      card.root.classList.toggle('mine', mine);
      card.button.hidden = !open;
      card.button.setAttribute('aria-pressed', String(mine));
      card.button.textContent = mine ? 'Your vote' : choice ? 'Switch my vote' : `Vote for ${card.version.label}`;
      card.button.classList.toggle('wait', !mine && (Boolean(choice) || !played.has(id)));
      if (counts) {
        const n = counts[id] || 0, pct = total ? Math.round(n / total * 100) : 0;
        card.result.hidden = false;
        card.fill.style.width = `${pct}%`;
        card.score.textContent = `${pct}%, ${n} ${n === 1 ? 'vote' : 'votes'}`;
      }
    }
  }
  async function vote(id) {
    const { version } = cards.get(id);
    if (busy || choice === id) return;
    if (!played.has(id) && !choice) { say(id, `Play ${version.label} first, then vote.`); return; }
    busy = true; say(id, 'Saving your vote…');
    try {
      const data = await call({ action: 'vote', choice: id });
      choice = data.choice; open = data.open; paint(data.counts);
      say(id, data.result === 'changed' ? `Vote moved to ${version.label}.` : `Vote counted for ${version.label}. Thank you.`);
    } catch (error) {
      if (error.code === 'closed') { open = false; paint(); }
      say(id, error.message);
    } finally { busy = false; }
  }
  function build(version, video) {
    const root = el('article', 'svCard'), screen = el('div', 'svScreen'), poster = el('button', 'svPoster');
    poster.type = 'button'; poster.setAttribute('aria-label', `Play ${version.label}`);
    if (version.poster) {
      const img = el('img'); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
      img.src = version.poster; img.onerror = () => img.remove();
      poster.append(img);
    }
    poster.insertAdjacentHTML('beforeend', '<span class="svPlay"><svg aria-hidden="true"><use href="#play"/></svg></span>');
    poster.addEventListener('click', () => play(version.id));
    screen.append(poster);
    const title = el('h3', '', version.label), button = el('button', 'btn');
    button.type = 'button'; button.addEventListener('click', () => vote(version.id));
    const result = el('div', 'svResult'), bar = el('div', 'svBar'), fill = el('span'), score = el('p');
    result.hidden = true; bar.setAttribute('aria-hidden', 'true'); bar.append(fill); result.append(bar, score);
    root.append(screen, title, result, button);
    cards.set(version.id, { root, screen, poster, button, result, fill, score, version, video });
    list.append(root);
  }
  async function start() {
    poll = await fetch('/data/song-vote.json', { cache: 'no-cache' }).then(r => r.json());
    const videos = poll.versions.map(v => parse(v.video));
    if (!poll.enabled || videos.some(v => !v)) return;
    poll.versions.forEach((v, i) => build(v, videos[i]));
    open = !poll.winner && !(poll.closesAt && Date.now() >= Date.parse(poll.closesAt));
    const won = cards.get(poll.winner);
    if (won) { won.root.classList.add('won'); rule.textContent = `Voting is over. ${won.version.label} won. It's the official single.`; }
    else if (!open) rule.textContent = 'One song, three versions. Voting has closed, but you can still play all three.';
    else if (poll.closesAt) rule.textContent += ` Voting closes ${new Date(poll.closesAt).toLocaleString([], { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' })}.`;
    paint();
    section.hidden = false;
    if (location.hash === '#song-vote') section.scrollIntoView();
    // Ask the server only when the section is close to view.
    const seen = new IntersectionObserver(async entries => {
      if (!entries.some(e => e.isIntersecting)) return;
      seen.disconnect();
      try { const data = await call({ action: 'status' }); if (busy || choice) return; choice = data.choice; open = data.open; paint(data.counts); } catch {}
    }, { rootMargin: '400px' });
    seen.observe(section);
  }
  start().catch(() => {});
})();
