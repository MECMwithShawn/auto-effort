// Injected into Codex Desktop Work pages through the local DevTools session.
// Mirrors the Linux composer-banner.js and composer-label.js without patching
// the signed Store package: DOM nodes are added next to the composer root.
(() => {
  if (window.__codexAdaptiveEffort) return;
  const valid = /^(none|minimal|low|medium|high|xhigh|max|ultra)$/;
  const uuid = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
  const efforts = new Map();
  let scheduled = false;

  // The packaged Work page keeps a fixed URL across chat switches.
  function composerConversation(root) {
    const key = Object.keys(root).find(name => name.startsWith('__reactFiber$'));
    let fiber = root[key];
    if (!fiber) return null;
    let top = fiber;
    while (top.return) top = top.return;
    if (top.stateNode?.current !== top && fiber.alternate) fiber = fiber.alternate;
    for (; fiber; fiber = fiber.return) {
      const id = fiber.memoizedProps?.conversationId;
      if (typeof id === 'string' && id.match(uuid)?.[0] === id) return id.toLowerCase();
    }
    return null;
  }

  function currentThread(root) {
    // Prefer an explicit thread attribute near the composer, then the route.
    for (let node = root; node && node !== document.body; node = node.parentElement) {
      for (const name of ['data-thread-id', 'data-conversation-id']) {
        const value = node.getAttribute?.(name);
        if (value && uuid.test(value)) return value.match(uuid)[0].toLowerCase();
      }
    }
    const conversation = composerConversation(root);
    if (conversation) return conversation;
    const match = decodeURIComponent(location.href).match(uuid);
    return match ? match[0].toLowerCase() : null;
  }

  function makeBanner() {
    const outer = document.createElement('div');
    outer.setAttribute('data-codex-adaptive-banner', '');
    outer.setAttribute('aria-hidden', 'true');
    Object.assign(outer.style, {
      boxSizing: 'border-box', width: '100%', marginBottom: '7px', padding: '6px 9px',
      borderRadius: '10px', background: 'color-mix(in srgb, currentColor 8%, transparent)',
      pointerEvents: 'none', userSelect: 'none',
    });
    const inner = document.createElement('div');
    Object.assign(inner.style, {
      background: '#08785e', color: '#fff', textAlign: 'center', fontSize: '13px',
      fontWeight: '700', lineHeight: '23px', letterSpacing: '0.22em',
    });
    inner.textContent = '⬢  CODEX  ⬢';
    outer.appendChild(inner);
    return outer;
  }

  function makeLabel() {
    const label = document.createElement('div');
    label.setAttribute('data-codex-adaptive-label', '');
    label.className = 'text-token-description text-xs';
    Object.assign(label.style, { textAlign: 'right', padding: '2px 8px' });
    return label;
  }

  function sync() {
    scheduled = false;
    for (const root of document.querySelectorAll('[data-codex-composer-root]')) {
      const placement = root.getAttribute('data-composer-placement');
      let banner = root.querySelector(':scope > [data-codex-adaptive-banner]');
      if ((placement === 'home' || placement === 'thread') && !banner) {
        root.insertBefore(makeBanner(), root.firstChild);
      } else if (placement !== 'home' && placement !== 'thread' && banner) {
        banner.remove();
      }
      const next = root.nextElementSibling;
      let label = next?.hasAttribute('data-codex-adaptive-label') ? next : null;
      const thread = placement === 'home' ? null : currentThread(root);
      const effort = thread ? efforts.get(thread) : null;
      if (!effort) {
        label?.remove();
        continue;
      }
      if (!label) {
        label = makeLabel();
        root.after(label);
      }
      const text = 'Auto effort: ' + effort;
      if (label.textContent !== text) label.textContent = text;
    }
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(sync);
  }

  Object.defineProperty(window, '__codexAdaptiveEffort', { value: Object.freeze({
    set(values) {
      for (const [id, effort] of Object.entries(values ?? {})) {
        if (!uuid.test(id)) continue;
        if (valid.test(effort)) efforts.set(id.toLowerCase(), effort);
        else efforts.delete(id.toLowerCase());
      }
      schedule();
      return true;
    },
    diagnose() {
      const roots = [...document.querySelectorAll('[data-codex-composer-root]')];
      return {
        roots: roots.length,
        placements: roots.map(root => root.getAttribute('data-composer-placement')),
        banners: document.querySelectorAll('[data-codex-adaptive-banner]').length,
        labels: document.querySelectorAll('[data-codex-adaptive-label]').length,
        label: document.querySelector('[data-codex-adaptive-label]')?.textContent ?? null,
        thread: roots.map(currentThread).find(Boolean) ?? null,
        route: location.href.replace(uuid, '<thread>').slice(0, 200),
      };
    },
  }) });

  const start = () => {
    new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
    // Client-side navigation does not always mutate the composer root.
    setInterval(schedule, 1000);
    schedule();
  };
  if (document.documentElement) start();
  else document.addEventListener('DOMContentLoaded', start, { once: true });
})();
