'use strict';
// The screen picker's page. Names come from other apps' windows, so they are
// only ever set as text.
(async () => {
  const list = document.getElementById('list');
  const share = document.getElementById('share');
  const sources = await window.taifaPicker.list();
  const options = [];
  let chosen = -1;

  function select(i, focus) {
    chosen = i;
    options.forEach((o, n) => {
      o.setAttribute('aria-checked', String(n === i));
      o.tabIndex = n === i ? 0 : -1;
    });
    share.disabled = false;
    if (focus) options[i].focus();
  }

  for (const [kind, title] of [['screen', 'Screens'], ['window', 'Windows']]) {
    const group = sources.map((s, i) => ({ ...s, i })).filter((s) => s.kind === kind);
    if (!group.length) continue;
    const heading = document.createElement('h2');
    heading.textContent = title;
    list.append(heading);
    for (const s of group) {
      const option = document.createElement('button');
      option.type = 'button';
      option.className = 'source';
      option.setAttribute('role', 'radio');
      option.setAttribute('aria-checked', 'false');
      option.title = s.name;
      const view = document.createElement('span');
      view.className = 'view';
      if (s.image) {
        const img = document.createElement('img');
        img.alt = '';
        img.src = s.image;
        view.append(img);
      }
      const name = document.createElement('span');
      name.className = 'name';
      name.textContent = s.name;
      option.append(view, name);
      const at = options.length;
      option.dataset.index = String(s.i);
      option.tabIndex = at === 0 ? 0 : -1;
      option.addEventListener('click', () => select(at));
      option.addEventListener('dblclick', send);
      list.append(option);
      options.push(option);
    }
  }

  function send() {
    if (chosen >= 0) window.taifaPicker.choose(Number(options[chosen].dataset.index));
  }
  share.addEventListener('click', send);
  document.getElementById('cancel').addEventListener('click', () => window.taifaPicker.cancel());
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { window.taifaPicker.cancel(); return; }
    const at = options.indexOf(document.activeElement);
    if (at < 0) return;
    const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (step) {
      e.preventDefault();
      select((at + step + options.length) % options.length, true);
    } else if (e.key === 'Enter' && at === chosen) {
      e.preventDefault();
      send();
    }
  });
  options[0]?.focus();
})();
