// Base's head script sets data-winter when it's in season
const root = document.documentElement;
const OFF = 'cx-snow-off';

if (root.dataset.winter) {
  const buttons = document.querySelectorAll('[data-snow]');
  let on = root.dataset.winter === 'on';

  let stop: (() => void) | undefined;
  const apply = async () => {
    root.dataset.winter = on ? 'on' : 'off';
    for (const b of buttons) b.setAttribute('aria-checked', String(on));
    if (!on) { stop?.(); stop = undefined; return; }
    const { snow } = await import('./snow');
    // Snow follows the letters in the titles, so it needs the real font
    await document.fonts.ready;
    if (on) stop ??= snow();
  };

  for (const b of buttons) b.addEventListener('click', () => {
    on = !on;
    try { on ? localStorage.removeItem(OFF) : localStorage.setItem(OFF, '1'); } catch {}
    apply();
  });
  if (!on || document.readyState === 'complete') apply();
  else addEventListener('load', apply, { once: true });
}
