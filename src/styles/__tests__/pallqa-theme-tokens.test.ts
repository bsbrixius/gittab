import { expect } from '@open-wc/testing';
import { settingsStore } from '../../stores/settings.store.ts';
import { getThemeFromCSS } from '../../graph/canvas-renderer.ts';
import { DEFAULT_WORKSPACE_COLOR, WORKSPACE_COLORS } from '../../services/workspace.service.ts';

describe('PallQa Teal & Slate theme tokens', () => {
  afterEach(() => {
    settingsStore.getState().setGraphColorScheme('default');
  });

  it('clears inline --color-branch-* overrides when graph scheme is default so light/dark CSS tokens apply', () => {
    const root = document.documentElement;

    settingsStore.getState().setGraphColorScheme('vibrant');
    expect(root.style.getPropertyValue('--color-branch-1').trim()).to.not.equal('');
    expect(root.style.getPropertyValue('--color-branch-8').trim()).to.not.equal('');

    settingsStore.getState().setGraphColorScheme('default');
    for (let i = 1; i <= 8; i++) {
      expect(
        root.style.getPropertyValue(`--color-branch-${i}`).trim(),
        `expected --color-branch-${i} inline override to be cleared for default scheme`,
      ).to.equal('');
    }
    expect(root.getAttribute('data-graph-scheme')).to.equal('default');
  });

  it('exposes 16 distinct PallQa branch colors with #2dd4bf first in canvas theme fallback', () => {
    settingsStore.getState().setGraphColorScheme('default');
    const theme = getThemeFromCSS();

    expect(theme.laneColors).to.have.length(16);
    expect(new Set(theme.laneColors).size).to.equal(16);
    expect(theme.laneColors[0].toLowerCase()).to.equal('#2dd4bf');
  });

  it('uses PallQa teal (#0d9488) as the default workspace color', () => {
    expect(DEFAULT_WORKSPACE_COLOR).to.equal('#0d9488');
    expect(WORKSPACE_COLORS[0]).to.equal('#0d9488');
  });
});
