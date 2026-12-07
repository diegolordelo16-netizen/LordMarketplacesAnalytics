/** Visualização local dos estados já observados no Cockpit, sem novas consultas. */
const PAUSE_KEY = 'lord-cockpit-zeus-paused';

export function mascotState({activity, speaking, hidden, paused, reducedMotion} = {}) {
  const state = speaking ? 'briefing' : activity;
  const labels = {
    checking: 'Consultando o painel',
    working: 'Tarefas em execução',
    briefing: 'Jarvis narrando',
    idle: 'Em espera',
    unknown: 'Status das tarefas indisponível',
  };
  return {
    label: Object.hasOwn(labels, state) ? labels[state] : labels.unknown,
    animated: !hidden && !paused && !reducedMotion &&
      (state === 'checking' || state === 'working' || state === 'briefing'),
  };
}

if (typeof document !== 'undefined') {
  const root = document.getElementById('view');
  if (root) {
    const preference = matchMedia('(prefers-reduced-motion: reduce)');
    let paused = false;
    try { paused = localStorage.getItem(PAUSE_KEY) === 'true'; } catch { /* Temporary preference. */ }

    const sync = () => {
      const mascot = root.querySelector('[data-zeus]');
      if (!mascot) return;
      const status = mascot.querySelector('[data-zeus-status]');
      const toggle = mascot.querySelector('[data-zeus-toggle]');
      const current = mascotState({
        activity: mascot.dataset.activity,
        speaking: !!root.querySelector('.lord-voice-button[data-speaking="true"]'),
        hidden: document.hidden,
        paused,
        reducedMotion: preference.matches,
      });
      const motion = current.animated ? 'work' : 'rest';
      if (mascot.dataset.motion !== motion) mascot.dataset.motion = motion;
      if (status.textContent !== current.label) status.textContent = current.label;
      toggle.hidden = preference.matches;
      toggle.setAttribute('aria-pressed', String(paused));
      toggle.title = paused ? 'Retomar animação' : 'Pausar animação';
    };
    root.addEventListener('click', event => {
      if (!event.target.closest?.('[data-zeus-toggle]')) return;
      paused = !paused;
      try { localStorage.setItem(PAUSE_KEY, String(paused)); } catch { /* This view still pauses. */ }
      sync();
    });
    // React to the existing pulse and narration state, including replaced dashboard views.
    const observer = new MutationObserver(records => {
      if (records.some(record => record.type === 'attributes' ||
        record.target === root || [...record.addedNodes].some(node => node.nodeType === 1 &&
          (node.matches('[data-zeus], .lord-voice-controls') ||
            node.querySelector('[data-zeus], .lord-voice-controls'))))) sync();
    });
    observer.observe(root, {childList: true, subtree: true, attributes: true, attributeFilter: ['data-activity', 'data-speaking']});
    document.addEventListener('visibilitychange', sync);
    preference.addEventListener('change', sync);
    sync();
  }
}
