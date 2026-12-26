import { expect, fixture } from '@open-wc/testing';
import {
  renderGitTabMark,
  renderGitTabGlyph,
  renderAllWorkspacesIcon,
  renderNewWorkspaceIcon,
  renderManageWorkspacesIcon,
  renderOpenRepoIcon,
  renderCloneRepoIcon,
  renderInitRepoIcon,
  renderScanReposIcon,
  renderProfilesIcon,
  renderRepoTabIcon,
  renderFetchIcon,
  renderPullIcon,
  renderPushIcon,
  renderSearchCommitsIcon,
  renderCommandPaletteIcon,
  renderShortcutsIcon,
  renderSettingsIcon,
  renderBranchIcon,
  renderMergeIcon,
  renderCommitIcon,
  renderTagIcon,
  renderStashIcon,
  renderWorktreeIcon,
  renderSparklesIcon,
  renderCloseIcon,
  renderPlusIcon,
  renderMinusIcon,
  renderCheckIcon,
  renderChevronRightIcon,
  renderChevronDownIcon,
  renderChevronLeftIcon,
  renderArrowLeftIcon,
  renderRefreshIcon,
  renderTrashIcon,
  renderCopyIcon,
  renderEditIcon,
  renderExternalLinkIcon,
  renderTerminalIcon,
  renderFileIcon,
} from '../gittab-icons.ts';

const ICONS = [
  ['renderGitTabMark', renderGitTabMark],
  ['renderGitTabGlyph', renderGitTabGlyph],
  ['renderAllWorkspacesIcon', renderAllWorkspacesIcon],
  ['renderNewWorkspaceIcon', renderNewWorkspaceIcon],
  ['renderManageWorkspacesIcon', renderManageWorkspacesIcon],
  ['renderOpenRepoIcon', renderOpenRepoIcon],
  ['renderCloneRepoIcon', renderCloneRepoIcon],
  ['renderInitRepoIcon', renderInitRepoIcon],
  ['renderScanReposIcon', renderScanReposIcon],
  ['renderProfilesIcon', renderProfilesIcon],
  ['renderRepoTabIcon', renderRepoTabIcon],
  ['renderFetchIcon', renderFetchIcon],
  ['renderPullIcon', renderPullIcon],
  ['renderPushIcon', renderPushIcon],
  ['renderSearchCommitsIcon', renderSearchCommitsIcon],
  ['renderCommandPaletteIcon', renderCommandPaletteIcon],
  ['renderShortcutsIcon', renderShortcutsIcon],
  ['renderSettingsIcon', renderSettingsIcon],
  ['renderBranchIcon', renderBranchIcon],
  ['renderMergeIcon', renderMergeIcon],
  ['renderCommitIcon', renderCommitIcon],
  ['renderTagIcon', renderTagIcon],
  ['renderStashIcon', renderStashIcon],
  ['renderWorktreeIcon', renderWorktreeIcon],
  ['renderSparklesIcon', renderSparklesIcon],
  ['renderCloseIcon', renderCloseIcon],
  ['renderPlusIcon', renderPlusIcon],
  ['renderMinusIcon', renderMinusIcon],
  ['renderCheckIcon', renderCheckIcon],
  ['renderChevronRightIcon', renderChevronRightIcon],
  ['renderChevronDownIcon', renderChevronDownIcon],
  ['renderChevronLeftIcon', renderChevronLeftIcon],
  ['renderArrowLeftIcon', renderArrowLeftIcon],
  ['renderRefreshIcon', renderRefreshIcon],
  ['renderTrashIcon', renderTrashIcon],
  ['renderCopyIcon', renderCopyIcon],
  ['renderEditIcon', renderEditIcon],
  ['renderExternalLinkIcon', renderExternalLinkIcon],
  ['renderTerminalIcon', renderTerminalIcon],
  ['renderFileIcon', renderFileIcon],
] as const;

describe('gittab-icons', () => {
  for (const [name, renderFn] of ICONS) {
    it(`${name} renders a 24x24 decorative SVG`, async () => {
      const el = await fixture<SVGElement>(renderFn());
      expect(el.tagName.toLowerCase()).to.equal('svg');
      expect(el.getAttribute('viewBox')).to.equal('0 0 24 24');
      expect(el.getAttribute('aria-hidden')).to.equal('true');
      expect(el.getAttribute('class')).to.be.null;
      expect(el.children.length, `${name} should contain SVG child elements`).to.be.greaterThan(0);
      for (const child of Array.from(el.children)) {
        expect(
          child.namespaceURI,
          `${name} child <${child.tagName}> must use the SVG namespace`,
        ).to.equal('http://www.w3.org/2000/svg');
      }
    });

    it(`${name} forwards an optional className`, async () => {
      const el = await fixture<SVGElement>(renderFn('custom-icon'));
      expect(el.classList.contains('custom-icon')).to.be.true;
    });
  }
});
