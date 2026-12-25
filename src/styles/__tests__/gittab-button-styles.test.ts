import { expect, fixture, html } from '@open-wc/testing';
import { LitElement, html as litHtml } from 'lit';
import {
  sharedStyles,
  buttonStyles,
  gitTabVisualStyles,
} from '../shared-styles.ts';

function sheetsOf(root: ShadowRoot): CSSStyleSheet[] {
  return [...(root.adoptedStyleSheets ?? []), ...Array.from(root.styleSheets ?? [])];
}

function styleRules(root: ShadowRoot): CSSStyleRule[] {
  const out: CSSStyleRule[] = [];
  for (const sheet of sheetsOf(root)) {
    for (const rule of Array.from(sheet.cssRules)) {
      if (rule instanceof CSSStyleRule) out.push(rule);
    }
  }
  return out;
}

class GitTabButtonProbe extends LitElement {
  static styles = [sharedStyles, buttonStyles];
  render() {
    return litHtml`
      <button class="btn btn-primary">Commit</button>
      <button class="btn btn-secondary">Cancel</button>
      <button class="btn btn-ghost">More</button>
      <button class="btn btn-danger">Delete</button>
      <button class="btn-icon" aria-label="Refresh">
        <svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor">
          <path d="M12 5v14" />
        </svg>
      </button>
      <svg class="graph-svg" viewBox="0 0 24 24" fill="none" stroke="currentColor">
        <path d="M12 0v24" />
      </svg>
    `;
  }
}
customElements.define('gittab-button-probe', GitTabButtonProbe);

describe('GitTab visual button and icon styles', () => {
  it('composes gitTabVisualStyles into sharedStyles', () => {
    expect(sharedStyles.cssText).to.contain(gitTabVisualStyles.cssText.trim());
  });

  it('applies unified 1.75px rounded strokes to UI icons while excluding .graph-svg', async () => {
    const el = await fixture<GitTabButtonProbe>(html`<gittab-button-probe></gittab-button-probe>`);
    const uiSvg = el.shadowRoot!.querySelector('.ui-icon')!;
    const graphSvg = el.shadowRoot!.querySelector('.graph-svg')!;

    const uiStyle = getComputedStyle(uiSvg);
    expect(uiStyle.strokeLinecap).to.equal('round');
    expect(uiStyle.strokeLinejoin).to.equal('round');
    expect(parseFloat(uiStyle.strokeWidth)).to.equal(1.75);

    const graphStyle = getComputedStyle(graphSvg);
    expect(graphStyle.strokeLinecap).to.not.equal('round');
  });

  it('adopts GitTab button token rules into the shadow root', async () => {
    const el = await fixture<GitTabButtonProbe>(html`<gittab-button-probe></gittab-button-probe>`);
    const rules = styleRules(el.shadowRoot as ShadowRoot);

    const primaryRule = rules.find((r) => r.selectorText === '.btn-primary');
    expect(primaryRule, '.btn-primary rule exists').to.exist;
    expect(primaryRule?.style.getPropertyValue('background')).to.contain('--btn-primary-gradient');

    const secondaryHoverRule = rules.find((r) => r.selectorText.includes('.btn-secondary:hover'));
    expect(secondaryHoverRule, '.btn-secondary:hover rule exists').to.exist;
    expect(secondaryHoverRule?.style.getPropertyValue('border-color')).to.contain('--btn-border-hover');

    const btnRule = rules.find((r) => r.selectorText === '.btn');
    expect(btnRule, '.btn rule exists').to.exist;
    expect(btnRule?.style.getPropertyValue('border-radius')).to.contain('--btn-radius');
  });
});
