/**
 * Tests for gn-left-panel section reordering via right-click context menu
 * (Move Up, Move Down, Reset Order), localStorage persistence, sanitization,
 * Escape overlay-stack guard, and order-agnostic expand-full layout.
 */

// ── Tauri mock (must be set before any imports) ────────────────────────────
let cbId = 0;
(globalThis as Record<string, unknown>).__TAURI_INTERNALS__ = {
  invoke: () => Promise.resolve([]),
  transformCallback: () => cbId++,
};
(globalThis as Record<string, unknown>).__TAURI_EVENT_PLUGIN_INTERNALS__ = {
  convertCallback: () => 0,
  unregisterListener: () => {},
};

// ── Imports (after Tauri mock) ─────────────────────────────────────────────
import { expect, fixture, html } from '@open-wc/testing';
import '../gn-left-panel.ts';
import {
  DEFAULT_LEFT_PANEL_ORDER,
  LEFT_PANEL_ORDER_STORAGE_KEY,
  sanitizeSectionOrder,
  type GnLeftPanel,
} from '../gn-left-panel.ts';
import { repositoryStore } from '../../../stores/index.ts';
import { pushOverlay, removeOverlay, resetOverlayStack } from '../../../utils/overlay-stack.ts';
import type { Repository } from '../../../types/git.types.ts';

function mockRepo(path = '/repo/demo'): Repository {
  return {
    path,
    name: 'demo',
    isValid: true,
    isBare: false,
    headRef: 'main',
    detachedHeadOid: null,
    state: 'clean',
    isShallow: false,
    isPartialClone: false,
    cloneFilter: null,
  };
}

function sectionIds(el: GnLeftPanel): string[] {
  return Array.from(el.shadowRoot!.querySelectorAll('section[data-section-id]')).map(
    (s) => s.getAttribute('data-section-id')!,
  );
}

function headerFor(el: GnLeftPanel, id: string): HTMLElement {
  return el.shadowRoot!.querySelector<HTMLElement>(
    `section[data-section-id="${id}"] > .section-header`,
  )!;
}

function openContextMenu(el: GnLeftPanel, id: string): void {
  headerFor(el, id).dispatchEvent(
    new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: 40,
      clientY: 60,
    }),
  );
}

function menuButton(el: GnLeftPanel, label: string): HTMLButtonElement {
  const buttons = Array.from(
    el.shadowRoot!.querySelectorAll<HTMLButtonElement>('.context-menu-item'),
  );
  const found = buttons.find((b) => b.textContent?.trim() === label);
  if (!found) throw new Error(`Menu item "${label}" not found`);
  return found;
}

describe('gn-left-panel reordering', () => {
  beforeEach(() => {
    resetOverlayStack();
    localStorage.removeItem(LEFT_PANEL_ORDER_STORAGE_KEY);
    repositoryStore.getState().reset();
    repositoryStore.getState().addRepository(mockRepo());
  });

  afterEach(() => {
    resetOverlayStack();
    localStorage.removeItem(LEFT_PANEL_ORDER_STORAGE_KEY);
  });

  it('renders sections in default order', async () => {
    const el = await fixture<GnLeftPanel>(html`<gn-left-panel></gn-left-panel>`);
    expect(sectionIds(el)).to.deep.equal([...DEFAULT_LEFT_PANEL_ORDER]);
  });

  it('disables Move Up on the first section, Move Down on the last, and Reset Order when default', async () => {
    const el = await fixture<GnLeftPanel>(html`<gn-left-panel></gn-left-panel>`);

    openContextMenu(el, 'branches');
    await el.updateComplete;
    expect(menuButton(el, 'Move Up').disabled).to.equal(true);
    expect(menuButton(el, 'Move Down').disabled).to.equal(false);
    expect(menuButton(el, 'Reset Order').disabled).to.equal(true);

    openContextMenu(el, 'gitflow');
    await el.updateComplete;
    expect(menuButton(el, 'Move Up').disabled).to.equal(false);
    expect(menuButton(el, 'Move Down').disabled).to.equal(true);
  });

  it('reorders sections via Move Down / Move Up and persists across fresh mount', async () => {
    const el = await fixture<GnLeftPanel>(html`<gn-left-panel></gn-left-panel>`);

    openContextMenu(el, 'branches');
    await el.updateComplete;
    menuButton(el, 'Move Down').click();
    await el.updateComplete;

    expect(sectionIds(el)).to.deep.equal([
      'worktrees',
      'branches',
      'stashes',
      'tags',
      'pull-requests',
      'gitflow',
    ]);

    openContextMenu(el, 'tags');
    await el.updateComplete;
    menuButton(el, 'Move Up').click();
    await el.updateComplete;

    const expected = ['worktrees', 'branches', 'tags', 'stashes', 'pull-requests', 'gitflow'];
    expect(sectionIds(el)).to.deep.equal(expected);
    expect(JSON.parse(localStorage.getItem(LEFT_PANEL_ORDER_STORAGE_KEY)!)).to.deep.equal(
      expected,
    );

    // Fresh mount loads the persisted order
    const remounted = await fixture<GnLeftPanel>(html`<gn-left-panel></gn-left-panel>`);
    expect(sectionIds(remounted)).to.deep.equal(expected);
  });

  it('restores default order via Reset Order and updates localStorage', async () => {
    localStorage.setItem(
      LEFT_PANEL_ORDER_STORAGE_KEY,
      JSON.stringify(['tags', 'stashes', 'branches', 'worktrees', 'pull-requests', 'gitflow']),
    );
    const el = await fixture<GnLeftPanel>(html`<gn-left-panel></gn-left-panel>`);
    expect(sectionIds(el)[0]).to.equal('tags');

    openContextMenu(el, 'tags');
    await el.updateComplete;
    expect(menuButton(el, 'Reset Order').disabled).to.equal(false);
    menuButton(el, 'Reset Order').click();
    await el.updateComplete;

    expect(sectionIds(el)).to.deep.equal([...DEFAULT_LEFT_PANEL_ORDER]);
    expect(JSON.parse(localStorage.getItem(LEFT_PANEL_ORDER_STORAGE_KEY)!)).to.deep.equal([
      ...DEFAULT_LEFT_PANEL_ORDER,
    ]);
  });

  it('sanitizes corrupted, duplicate, or partial persisted orders', async () => {
    expect(sanitizeSectionOrder('not-an-array')).to.deep.equal([...DEFAULT_LEFT_PANEL_ORDER]);
    expect(sanitizeSectionOrder(['tags', 'bogus', 'tags', 'stashes'])).to.deep.equal([
      'tags',
      'stashes',
      'branches',
      'worktrees',
      'pull-requests',
      'gitflow',
    ]);

    localStorage.setItem(LEFT_PANEL_ORDER_STORAGE_KEY, '{invalid-json');
    const el = await fixture<GnLeftPanel>(html`<gn-left-panel></gn-left-panel>`);
    expect(sectionIds(el)).to.deep.equal([...DEFAULT_LEFT_PANEL_ORDER]);
  });

  it('closes context menu on Escape only when no higher overlay owns Escape', async () => {
    const el = await fixture<GnLeftPanel>(html`<gn-left-panel></gn-left-panel>`);
    openContextMenu(el, 'branches');
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector('.section-context-menu')).to.exist;

    const topModal = {};
    pushOverlay(topModal);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector('.section-context-menu')).to.exist;

    removeOverlay(topModal);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await el.updateComplete;
    expect(el.shadowRoot!.querySelector('.section-context-menu')).to.equal(null);
  });

  it('applies expand-full to a secondary section even when moved above Branches', async () => {
    localStorage.setItem(
      LEFT_PANEL_ORDER_STORAGE_KEY,
      JSON.stringify(['tags', 'branches', 'worktrees', 'stashes', 'pull-requests', 'gitflow']),
    );
    const el = await fixture<GnLeftPanel>(html`<gn-left-panel></gn-left-panel>`);

    // Expand Tags and collapse Branches
    headerFor(el, 'tags').click();
    headerFor(el, 'branches').click();
    await el.updateComplete;

    const tagsSection = el.shadowRoot!.querySelector('section[data-section-id="tags"]')!;
    expect(tagsSection.classList.contains('expand-full')).to.equal(true);
  });
});
