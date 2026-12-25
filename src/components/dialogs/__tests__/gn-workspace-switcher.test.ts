/**
 * Tests for gn-workspace-switcher component (Ctrl+K Quick Workspace Switcher)
 */

// Mock Tauri API before importing modules that invoke Tauri commands
let invokeCalls: Array<{ command: string; args?: Record<string, unknown> }> = [];
const mockInvokeHandler: (command: string, args?: Record<string, unknown>) => Promise<unknown> =
  async (command, args) => {
    if (command === 'open_repository') {
      const path = String(args?.path ?? '');
      const name = path.split(/[\\/]/).pop() || path;
      return {
        path,
        name,
        isValid: true,
        isBare: false,
        headRef: 'refs/heads/main',
        detachedHeadOid: null,
        state: 'clean',
        isShallow: false,
        isPartialClone: false,
        cloneFilter: null,
      };
    }
    return null;
  };

(globalThis as Record<string, unknown>).__TAURI_INTERNALS__ = {
  invoke: (command: string, args?: Record<string, unknown>) => {
    invokeCalls.push({ command, args });
    return mockInvokeHandler(command, args);
  },
};

import { expect, fixture, html } from '@open-wc/testing';
import '../gn-workspace-switcher.ts';
import type { GnWorkspaceSwitcher } from '../gn-workspace-switcher.ts';
import { workspaceStore } from '../../../stores/workspace.store.ts';
import { repositoryStore } from '../../../stores/repository.store.ts';
import { DEFAULT_WORKSPACE_COLOR } from '../../../services/workspace.service.ts';
import {
  isOverlayOpen,
  isTopOverlay,
  pushOverlay,
  removeOverlay,
  resetOverlayStack,
} from '../../../utils/overlay-stack.ts';
import type { Repository, Workspace } from '../../../types/git.types.ts';

// ── Helpers ────────────────────────────────────────────────────────────────

function makeRepo(path: string, name?: string): Repository {
  const derivedName = name ?? (path.split(/[\\/]/).pop() || path);
  return {
    path,
    name: derivedName,
    isValid: true,
    isBare: false,
    headRef: 'refs/heads/main',
    detachedHeadOid: null,
    state: 'clean',
    isShallow: false,
    isPartialClone: false,
    cloneFilter: null,
  };
}

function makeWorkspace(overrides: Partial<Workspace> & { id: string; name: string }): Workspace {
  return {
    description: '',
    color: '#81c784',
    repositories: [],
    createdAt: '2026-01-01T00:00:00Z',
    lastOpened: null,
    ...overrides,
  };
}

function getItems(el: GnWorkspaceSwitcher): HTMLElement[] {
  return Array.from(el.shadowRoot!.querySelectorAll('.workspace-item')) as HTMLElement[];
}

function selectedIndexOf(el: GnWorkspaceSwitcher): number {
  return getItems(el).findIndex((item) => item.classList.contains('selected'));
}

async function waitForFrame(): Promise<void> {
  await new Promise((r) => requestAnimationFrame(() => setTimeout(r, 0)));
}

async function openSwitcher(el: GnWorkspaceSwitcher): Promise<void> {
  el.open = true;
  await el.updateComplete;
  await waitForFrame();
  await el.updateComplete;
}

// ── Tests ──────────────────────────────────────────────────────────────────

describe('gn-workspace-switcher', () => {
  let el: GnWorkspaceSwitcher;

  const sampleWorkspaces: Workspace[] = [
    makeWorkspace({
      id: 'ws-work',
      name: 'Work',
      description: 'Core backend and web services',
      color: '#ef5350',
      repositories: [
        { path: '/repos/api', name: 'api' },
        { path: '/repos/web', name: 'web' },
      ],
    }),
    makeWorkspace({
      id: 'ws-oss',
      name: 'Open Source',
      description: 'Community libraries and CLI tools',
      color: '',
      repositories: [{ path: '/repos/gittab', name: 'gittab' }],
    }),
    makeWorkspace({
      id: 'ws-empty',
      name: 'Sandbox',
      description: '',
      color: '#ce93d8',
      repositories: [],
    }),
  ];

  beforeEach(async () => {
    invokeCalls = [];
    resetOverlayStack();
    workspaceStore.getState().reset();
    repositoryStore.getState().reset();

    repositoryStore.getState().addRepository(makeRepo('/repos/alpha', 'alpha'));
    repositoryStore.getState().addRepository(makeRepo('/repos/beta', 'beta'));
    repositoryStore.getState().addRepository(makeRepo('/repos/gamma', 'gamma'));
    workspaceStore.getState().setWorkspaces(sampleWorkspaces);
    workspaceStore.getState().setActiveWorkspaceId(null);

    el = await fixture<GnWorkspaceSwitcher>(
      html`<gn-workspace-switcher></gn-workspace-switcher>`,
    );
    await el.updateComplete;
  });

  afterEach(() => {
    resetOverlayStack();
    workspaceStore.getState().reset();
    repositoryStore.getState().reset();
  });

  // ── Rendering & Ordering ────────────────────────────────────────────────
  describe('rendering', () => {
    it('starts closed and reflects open attribute', async () => {
      expect(el.open).to.be.false;
      expect(el.hasAttribute('open')).to.be.false;

      await openSwitcher(el);
      expect(el.open).to.be.true;
      expect(el.hasAttribute('open')).to.be.true;
    });

    it('lists "All" first with open repo count, Alt+0 badge, and active check when activeWorkspaceId is null', async () => {
      await openSwitcher(el);

      const items = getItems(el);
      expect(items.length).to.equal(4);

      const allRow = items[0];
      expect(allRow.textContent).to.include('All');
      expect(allRow.querySelector('.workspace-count')?.textContent?.trim()).to.include('3');
      expect(allRow.querySelector('.workspace-shortcut')?.textContent?.trim()).to.equal('Alt+0');
      expect(allRow.querySelector('.workspace-active-check')).to.exist;

      // Saved workspaces should not have active check when "All" is active
      expect(items[1].querySelector('.workspace-active-check')).to.not.exist;
    });

    it('renders saved workspaces with color dot (DEFAULT_WORKSPACE_COLOR fallback), name, description, repo count, Alt+1..9 badges, and active check', async () => {
      workspaceStore.getState().setActiveWorkspaceId('ws-oss');
      await openSwitcher(el);

      const items = getItems(el);
      expect(items.length).to.equal(4);

      // "All" is not active
      expect(items[0].querySelector('.workspace-active-check')).to.not.exist;

      // Workspace 1: Work (explicit color, 2 repos, Alt+1)
      const workRow = items[1];
      const workDot = workRow.querySelector('.workspace-color-dot') as HTMLElement;
      expect(workDot).to.exist;
      expect(workDot.style.background || workDot.style.backgroundColor).to.not.be.empty;
      expect(workRow.querySelector('.workspace-name')?.textContent?.trim()).to.equal('Work');
      expect(workRow.querySelector('.workspace-description')?.textContent?.trim()).to.equal(
        'Core backend and web services',
      );
      expect(workRow.querySelector('.workspace-count')?.textContent?.trim()).to.include('2');
      expect(workRow.querySelector('.workspace-shortcut')?.textContent?.trim()).to.equal('Alt+1');
      expect(workRow.querySelector('.workspace-active-check')).to.not.exist;

      // Workspace 2: Open Source (empty color -> DEFAULT_WORKSPACE_COLOR fallback, 1 repo, Alt+2, active)
      const ossRow = items[2];
      const ossDot = ossRow.querySelector('.workspace-color-dot') as HTMLElement;
      expect(ossDot).to.exist;
      expect(ossDot.getAttribute('style')).to.include(DEFAULT_WORKSPACE_COLOR);
      expect(ossRow.querySelector('.workspace-name')?.textContent?.trim()).to.equal('Open Source');
      expect(ossRow.querySelector('.workspace-count')?.textContent?.trim()).to.include('1');
      expect(ossRow.querySelector('.workspace-shortcut')?.textContent?.trim()).to.equal('Alt+2');
      expect(ossRow.querySelector('.workspace-active-check')).to.exist;

      // Workspace 3: Sandbox (no description element, 0 repos, Alt+3)
      const sandboxRow = items[3];
      expect(sandboxRow.querySelector('.workspace-description')).to.not.exist;
      expect(sandboxRow.querySelector('.workspace-count')?.textContent?.trim()).to.include('0');
      expect(sandboxRow.querySelector('.workspace-shortcut')?.textContent?.trim()).to.equal('Alt+3');
    });

    it('only renders Alt+1..9 badges for the first 9 workspaces (indices 0..8)', async () => {
      const elevenWorkspaces = Array.from({ length: 11 }, (_, i) =>
        makeWorkspace({ id: `ws-${i + 1}`, name: `Workspace ${i + 1}` }),
      );
      workspaceStore.getState().setWorkspaces(elevenWorkspaces);
      await openSwitcher(el);

      const items = getItems(el);
      expect(items.length).to.equal(12); // All + 11 workspaces
      expect(items[0].querySelector('.workspace-shortcut')?.textContent?.trim()).to.equal('Alt+0');
      expect(items[1].querySelector('.workspace-shortcut')?.textContent?.trim()).to.equal('Alt+1');
      expect(items[9].querySelector('.workspace-shortcut')?.textContent?.trim()).to.equal('Alt+9');
      expect(items[10].querySelector('.workspace-shortcut')).to.not.exist;
      expect(items[11].querySelector('.workspace-shortcut')).to.not.exist;
    });
  });

  // ── Search & Fuzzy Filtering ────────────────────────────────────────────
  describe('search and fuzzy filtering', () => {
    it('auto-focuses search input on open and exposes focusSearch()', async () => {
      await openSwitcher(el);
      const input = el.shadowRoot!.querySelector('.search-input') as HTMLInputElement;
      expect(el.shadowRoot!.activeElement).to.equal(input);

      input.blur();
      expect(el.shadowRoot!.activeElement).to.not.equal(input);

      el.focusSearch();
      expect(el.shadowRoot!.activeElement).to.equal(input);
    });

    it('filters workspaces by name and highlights matched text', async () => {
      await openSwitcher(el);
      const input = el.shadowRoot!.querySelector('.search-input') as HTMLInputElement;
      input.value = 'sandbox';
      input.dispatchEvent(new Event('input'));
      await el.updateComplete;

      const items = getItems(el);
      expect(items.length).to.equal(1);
      expect(items[0].querySelector('.workspace-name')?.textContent?.trim()).to.equal('Sandbox');
      expect(items[0].querySelector('.workspace-name mark')).to.exist;
      // Preserves original Alt+3 shortcut index even when filtered
      expect(items[0].querySelector('.workspace-shortcut')?.textContent?.trim()).to.equal('Alt+3');
    });

    it('ranks name matches ahead of fuzzy description matches', async () => {
      await openSwitcher(el);
      const input = el.shadowRoot!.querySelector('.search-input') as HTMLInputElement;
      input.value = 'sand';
      input.dispatchEvent(new Event('input'));
      await el.updateComplete;

      const items = getItems(el);
      expect(items.length).to.be.greaterThan(0);
      expect(items[0].querySelector('.workspace-name')?.textContent?.trim()).to.equal('Sandbox');
    });

    it('escapes HTML characters in workspace names and descriptions', async () => {
      workspaceStore.getState().setWorkspaces([
        makeWorkspace({
          id: 'ws-xss',
          name: '<img src=x onerror=alert(1)>',
          description: '<script>evil()</script>',
        }),
      ]);
      await openSwitcher(el);
      const input = el.shadowRoot!.querySelector('.search-input') as HTMLInputElement;
      input.value = 'img';
      input.dispatchEvent(new Event('input'));
      await el.updateComplete;

      expect(el.shadowRoot!.querySelector('img')).to.not.exist;
      expect(el.shadowRoot!.querySelector('script')).to.not.exist;
      expect(getItems(el)[0].querySelector('.workspace-name')?.textContent).to.include('<img');
    });

    it('filters workspaces by description', async () => {
      await openSwitcher(el);
      const input = el.shadowRoot!.querySelector('.search-input') as HTMLInputElement;
      input.value = 'backend';
      input.dispatchEvent(new Event('input'));
      await el.updateComplete;

      const items = getItems(el);
      expect(items.length).to.equal(1);
      expect(items[0].querySelector('.workspace-name')?.textContent?.trim()).to.equal('Work');
      expect(items[0].querySelector('.workspace-description mark')).to.exist;
    });

    it('shows empty state when query matches nothing', async () => {
      await openSwitcher(el);
      const input = el.shadowRoot!.querySelector('.search-input') as HTMLInputElement;
      input.value = 'zzzz-no-match';
      input.dispatchEvent(new Event('input'));
      await el.updateComplete;

      expect(getItems(el).length).to.equal(0);
      const empty = el.shadowRoot!.querySelector('.empty');
      expect(empty).to.exist;
      expect(empty!.textContent).to.include('No matching workspaces');
    });

    it('resets search query and selected index when reopened', async () => {
      await openSwitcher(el);
      const input = el.shadowRoot!.querySelector('.search-input') as HTMLInputElement;
      input.value = 'work';
      input.dispatchEvent(new Event('input'));
      await el.updateComplete;

      el.close();
      await el.updateComplete;

      await openSwitcher(el);
      expect(input.value).to.equal('');
      expect(selectedIndexOf(el)).to.equal(0);
      expect(getItems(el).length).to.equal(4);
    });
  });

  // ── Keyboard Navigation & Switching ─────────────────────────────────────
  describe('keyboard navigation and switching', () => {
    it('navigates items with ArrowDown, ArrowUp, End, and Home', async () => {
      await openSwitcher(el);
      const input = el.shadowRoot!.querySelector('.search-input') as HTMLInputElement;

      expect(selectedIndexOf(el)).to.equal(0);

      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      await el.updateComplete;
      expect(selectedIndexOf(el)).to.equal(1);

      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
      await el.updateComplete;
      expect(selectedIndexOf(el)).to.equal(3);

      // Clamps at bottom
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      await el.updateComplete;
      expect(selectedIndexOf(el)).to.equal(3);

      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
      await el.updateComplete;
      expect(selectedIndexOf(el)).to.equal(2);

      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
      await el.updateComplete;
      expect(selectedIndexOf(el)).to.equal(0);

      // Clamps at top
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
      await el.updateComplete;
      expect(selectedIndexOf(el)).to.equal(0);
    });

    it('switches to a workspace on Enter via switchToWorkspace and closes', async () => {
      await openSwitcher(el);

      let closeFired = false;
      el.addEventListener('close', () => {
        closeFired = true;
      });

      const input = el.shadowRoot!.querySelector('.search-input') as HTMLInputElement;
      // Move from "All" (0) to "Work" (1) and press Enter
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      await el.updateComplete;
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await el.updateComplete;

      expect(el.open).to.be.false;
      expect(closeFired).to.be.true;

      // Let switchToWorkspace finish its mocked IPC calls
      await new Promise((r) => setTimeout(r, 10));

      expect(workspaceStore.getState().activeWorkspaceId).to.equal('ws-work');
      expect(
        repositoryStore.getState().openRepositories.map((r) => r.repository.path),
      ).to.deep.equal(['/repos/api', '/repos/web']);
      expect(invokeCalls.some((c) => c.command === 'update_workspace_last_opened')).to.be.true;
    });

    it('clears activeWorkspaceId on Enter when "All" is selected and closes', async () => {
      workspaceStore.getState().setActiveWorkspaceId('ws-work');
      await openSwitcher(el);

      const input = el.shadowRoot!.querySelector('.search-input') as HTMLInputElement;
      // Index 0 is "All"
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await el.updateComplete;

      expect(el.open).to.be.false;
      expect(workspaceStore.getState().activeWorkspaceId).to.be.null;
    });

    it('switches workspace on row click and closes', async () => {
      await openSwitcher(el);
      const items = getItems(el);
      items[2].click(); // Open Source
      await el.updateComplete;

      expect(el.open).to.be.false;
      await new Promise((r) => setTimeout(r, 10));
      expect(workspaceStore.getState().activeWorkspaceId).to.equal('ws-oss');
    });

    it('ignores Enter safely when no items match the query', async () => {
      await openSwitcher(el);
      const input = el.shadowRoot!.querySelector('.search-input') as HTMLInputElement;
      input.value = 'no-match-xyz';
      input.dispatchEvent(new Event('input'));
      await el.updateComplete;

      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      await el.updateComplete;

      expect(el.open).to.be.true;
    });
  });

  // ── Hover Guard (pointerMovedSinceOpen) ─────────────────────────────────
  describe('hover guard', () => {
    it('ignores mouseenter until real mousemove occurs since open', async () => {
      await openSwitcher(el);
      const items = getItems(el);
      expect(selectedIndexOf(el)).to.equal(0);

      // Synthetic boundary mouseenter under a stationary cursor
      items[2].dispatchEvent(new MouseEvent('mouseenter'));
      await el.updateComplete;
      expect(selectedIndexOf(el)).to.equal(0);

      // Real pointer movement arms hover and selects
      items[1].dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      await el.updateComplete;
      expect(selectedIndexOf(el)).to.equal(1);

      // Subsequent mouseenter works once armed
      items[2].dispatchEvent(new MouseEvent('mouseenter'));
      await el.updateComplete;
      expect(selectedIndexOf(el)).to.equal(2);
    });

    it('re-arms hover guard on reopen', async () => {
      await openSwitcher(el);
      getItems(el)[1].dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      await el.updateComplete;
      expect(selectedIndexOf(el)).to.equal(1);

      el.close();
      await el.updateComplete;
      await openSwitcher(el);

      getItems(el)[2].dispatchEvent(new MouseEvent('mouseenter'));
      await el.updateComplete;
      expect(selectedIndexOf(el)).to.equal(0);
    });
  });

  // ── Overlay Stack, Escape & Focus Restoration ───────────────────────────
  describe('overlay stack, Escape, and focus restoration', () => {
    it('joins overlay stack on open and leaves on close', async () => {
      expect(isOverlayOpen()).to.be.false;

      await openSwitcher(el);
      expect(isOverlayOpen()).to.be.true;
      expect(isTopOverlay(el)).to.be.true;

      el.close();
      await el.updateComplete;
      expect(isOverlayOpen()).to.be.false;
    });

    it('removes itself from overlay stack when disconnected while open', async () => {
      await openSwitcher(el);
      expect(isOverlayOpen()).to.be.true;

      el.remove();
      expect(isOverlayOpen()).to.be.false;
    });

    it('closes on Escape only when it is the top overlay', async () => {
      await openSwitcher(el);

      const higherOverlay = {};
      pushOverlay(higherOverlay);

      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      await el.updateComplete;
      expect(el.open, 'must not close when another overlay is above it').to.be.true;

      removeOverlay(higherOverlay);
      document.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      );
      await el.updateComplete;
      expect(el.open, 'closes on Escape once top overlay').to.be.false;
    });

    it('closes when overlay backdrop is clicked', async () => {
      await openSwitcher(el);
      const overlay = el.shadowRoot!.querySelector('.overlay') as HTMLElement;
      overlay.click();
      await el.updateComplete;
      expect(el.open).to.be.false;
    });

    it('restores focus to previously focused element on close', async () => {
      const trigger = await fixture<HTMLButtonElement>(html`<button>Open</button>`);
      trigger.focus();
      expect(document.activeElement).to.equal(trigger);

      await openSwitcher(el);
      expect(document.activeElement).to.equal(el);

      el.close();
      await el.updateComplete;
      expect(document.activeElement).to.equal(trigger);
    });
  });

  // ── Footer & Manage Workspaces Action ───────────────────────────────────
  describe('footer and Manage Workspaces action', () => {
    it('renders navigation hints and Manage Workspaces button', async () => {
      await openSwitcher(el);
      const footer = el.shadowRoot!.querySelector('.footer');
      expect(footer).to.exist;
      expect(footer!.textContent).to.include('navigate');
      expect(footer!.textContent).to.include('close');

      const manageBtn = el.shadowRoot!.querySelector('.manage-btn') as HTMLButtonElement;
      expect(manageBtn).to.exist;
      expect(manageBtn.textContent).to.include('Manage Workspaces');
    });

    it('closes switcher and dispatches bubbling composed open-workspace-manager when Manage Workspaces is clicked', async () => {
      await openSwitcher(el);

      let receivedEvent: CustomEvent | null = null;
      const listener = (e: Event) => {
        receivedEvent = e as CustomEvent;
      };
      document.addEventListener('open-workspace-manager', listener);

      try {
        const manageBtn = el.shadowRoot!.querySelector('.manage-btn') as HTMLButtonElement;
        manageBtn.click();
        await el.updateComplete;

        expect(el.open).to.be.false;
        expect(receivedEvent).to.not.be.null;
        expect(receivedEvent!.bubbles).to.be.true;
        expect(receivedEvent!.composed).to.be.true;
      } finally {
        document.removeEventListener('open-workspace-manager', listener);
      }
    });
  });
});
