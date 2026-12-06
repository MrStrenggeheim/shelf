import { Download } from 'lucide';
import { el, icon } from './ui';
import { appUrl } from './api';

interface InstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

interface WindowControlsOverlay extends EventTarget {
  readonly visible: boolean;
}

let initialized = false;

/** Call after #window-actions exists. No installation UI appears without a browser offer. */
export function initializePwa(): void {
  if (initialized) return;
  initialized = true;

  const overlay = (navigator as Navigator & { windowControlsOverlay?: WindowControlsOverlay })
    .windowControlsOverlay;
  const updateOverlay = () => {
    document.documentElement.dataset.windowControlsOverlay = String(overlay?.visible ?? false);
  };
  updateOverlay();
  overlay?.addEventListener('geometrychange', updateOverlay);

  let deferredPrompt: InstallPromptEvent | undefined;
  let button: HTMLButtonElement | undefined;
  const clearInstall = () => {
    deferredPrompt = undefined;
    button?.remove();
    button = undefined;
  };

  window.addEventListener('beforeinstallprompt', (event) => {
    const actions = document.getElementById('window-actions');
    if (!actions) return;
    event.preventDefault();
    deferredPrompt = event as InstallPromptEvent;
    if (button) return;

    button = document.createElement('button');
    button.id = 'install-app';
    button.className = 'install-app';
    button.type = 'button';
    button.title = 'Install Shelf';
    button.setAttribute('aria-label', 'Install Shelf');
    button.append(icon(Download), el('span', '', 'Install'));
    button.addEventListener('click', async () => {
      const prompt = deferredPrompt;
      clearInstall();
      if (!prompt) return;
      try {
        await prompt.prompt();
        await prompt.userChoice;
      } catch (error) {
        console.warn('Shelf installation prompt failed:', error);
      }
    });
    actions.append(button);
  });
  window.addEventListener('appinstalled', clearInstall);

  if (import.meta.env.PROD && window.isSecureContext && 'serviceWorker' in navigator) {
    const register = () => {
      void navigator.serviceWorker.register(appUrl('/sw.js'), { scope: appUrl('/'), updateViaCache: 'none' })
        .catch((error: unknown) => console.warn('Shelf offline shell registration failed:', error));
    };
    if (document.readyState === 'complete') register();
    else window.addEventListener('load', register, { once: true });
  }
}
