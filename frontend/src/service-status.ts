import { TriangleAlert, WifiOff } from 'lucide';
import { button, el, icon } from './ui';

export interface ServiceHealth {
  basic_memory?: { available: boolean };
  navigation?: { error: string | null; pending: boolean; issue?: string; run?: number };
}

export function initializeServiceStatus(actions: HTMLElement) {
  const popup = el('div', 'service-status');
  const trigger = button('Shelf status', TriangleAlert, () => setOpen(card.hidden === true), 'icon-button');
  const card = el('div', 'pane-menu-items status-card');
  card.id = 'service-status-card';
  trigger.setAttribute('aria-controls', card.id);
  function setOpen(open: boolean) {
    card.hidden = !open;
    trigger.setAttribute('aria-expanded', String(open));
  }
  setOpen(false);
  document.addEventListener('click', event => {
    if (!card.hidden && !popup.contains(event.target as Node)) setOpen(false);
  }, { capture: true });
  popup.hidden = true;
  popup.append(trigger, card);
  actions.prepend(popup);
  const announcement = el('span', 'status-announcement');
  announcement.setAttribute('role', 'status');
  actions.append(announcement);
  let lastNotice = '';

  function display(issues: [string, string][], disconnected = false) {
    const notice = issues.map(([title]) => title).join('. ');
    const signature = JSON.stringify([issues, disconnected]);
    if (signature === lastNotice) return;
    lastNotice = signature;
    announcement.textContent = notice;
    if (!issues.length) {
      if (popup.contains(document.activeElement)) actions.querySelector<HTMLElement>('#toggle-outline')?.focus();
      setOpen(false);
      popup.hidden = true;
      return;
    }
    popup.hidden = false;
    const glyph = icon(disconnected ? WifiOff : TriangleAlert);
    glyph.style.color = disconnected ? 'var(--error)' : 'var(--warning)';
    trigger.replaceChildren(glyph);
    trigger.title = notice;
    trigger.setAttribute('aria-label', notice);
    card.replaceChildren();
    for (const [title, body] of issues) {
      const section = el('section');
      section.append(el('strong', '', title), el('p', '', body));
      card.append(section);
    }
  }
  return {
    update(health: ServiceHealth) {
      const issues: [string, string][] = [];
      if (health.basic_memory?.available === false) {
        issues.push(['Search and saving are unavailable', 'You can still read pages. Keep your draft in this browser and save once the service reconnects.']);
      }
      const nav = health.navigation;
      if (nav?.error) {
        issues.push(nav.issue === 'search_index'
          ? ['Search couldn’t update', 'Open the page in Explorer to read your saved edits. Searching for new wording may miss the page until the next successful update.']
          : ['Page lists may be out of date', 'Recent changes may be missing from folder indexes and logs. You can still open a saved page from Explorer.']);
      }
      display(issues, health.basic_memory?.available === false);
    },
    unreachable(error: unknown) {
      if (popup.hidden || trigger.title !== 'Shelf is unreachable') {
        console.warn('Shelf status request failed', error);
      }
      display([['Shelf is unreachable', 'Check your connection to the Shelf server. Shelf will check again automatically while this window is open.']], true);
    },
    dismiss() {
      if (card.hidden) return false;
      setOpen(false);
      trigger.focus();
      return true;
    },
  };
}
