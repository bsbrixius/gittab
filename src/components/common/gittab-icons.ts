/**
 * GitTab Brand & UI Symbol Kit
 *
 * Unified vector icon language built on a 24x24 grid:
 * - Architectural layered repository/workspace tabs
 * - Consistent 1.75px rounded stroke weight
 * - Optical Git commit nodes (solid/ring dots) for repository semantics
 */

import { html, nothing, type TemplateResult } from 'lit';

const STROKE_ATTRS = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: '1.75',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
} as const;

function renderIconSvg(
  content: TemplateResult,
  className?: string,
  extraViewBox: string = STROKE_ATTRS.viewBox,
): TemplateResult {
  return html`<svg
    class=${className ?? nothing}
    viewBox=${extraViewBox}
    fill=${STROKE_ATTRS.fill}
    stroke=${STROKE_ATTRS.stroke}
    stroke-width=${STROKE_ATTRS.strokeWidth}
    stroke-linecap=${STROKE_ATTRS.strokeLinecap}
    stroke-linejoin=${STROKE_ATTRS.strokeLinejoin}
    aria-hidden="true"
  >${content}</svg>`;
}

/**
 * Full-color GitTab vector brand mark.
 * Layered obsidian-slate repository tabs fused with a sky/emerald Git fork
 * and three luminous commit nodes.
 */
export function renderGitTabMark(className?: string): TemplateResult {
  return html`<svg
    class=${className ?? nothing}
    viewBox="0 0 24 24"
    fill="none"
    aria-hidden="true"
  >
    <defs>
      <linearGradient id="gt-mark-bg" x1="2" y1="1" x2="22" y2="23" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#1A2C4E" />
        <stop offset="100%" stop-color="#0B1324" />
      </linearGradient>
      <linearGradient id="gt-mark-back" x1="5" y1="4" x2="18" y2="10" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#355286" />
        <stop offset="100%" stop-color="#223558" />
      </linearGradient>
      <linearGradient id="gt-mark-front" x1="4" y1="7" x2="20" y2="20" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#233C68" />
        <stop offset="100%" stop-color="#142442" />
      </linearGradient>
      <linearGradient id="gt-mark-branch" x1="9" y1="8" x2="16" y2="17" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stop-color="#38BDF8" />
        <stop offset="100%" stop-color="#34D399" />
      </linearGradient>
    </defs>
    <rect width="24" height="24" rx="5.5" fill="url(#gt-mark-bg)" />
    <path
      d="M5.5 7.5A2 2 0 0 1 7.5 5.5h4.2a1.6 1.6 0 0 1 1.25.6L14 7.5h2.5a2 2 0 0 1 2 2v1.2H5.5V7.5Z"
      fill="url(#gt-mark-back)"
      stroke="#6366F1"
      stroke-opacity="0.45"
      stroke-width="0.6"
    />
    <rect
      x="4.25"
      y="8.75"
      width="15.5"
      height="11"
      rx="2.25"
      fill="url(#gt-mark-front)"
      stroke="#38BDF8"
      stroke-opacity="0.45"
      stroke-width="0.7"
    />
    <path
      d="M5.75 8.75h6.5"
      stroke="#38BDF8"
      stroke-width="1.35"
      stroke-linecap="round"
    />
    <path
      d="M9.5 16.5V11.8"
      stroke="#38BDF8"
      stroke-width="1.75"
      stroke-linecap="round"
    />
    <path
      d="M9.5 16.5c0-2.6 5.2-1.8 5.2-4.6"
      stroke="url(#gt-mark-branch)"
      stroke-width="1.75"
      stroke-linecap="round"
    />
    <circle cx="9.5" cy="17.1" r="1.45" fill="#0B1324" stroke="#38BDF8" stroke-width="1.45" />
    <circle cx="9.5" cy="11.6" r="1.45" fill="#E0F2FE" stroke="#38BDF8" stroke-width="1.25" />
    <circle cx="14.7" cy="11.6" r="1.45" fill="#D1FAE5" stroke="#34D399" stroke-width="1.25" />
  </svg>`;
}

/**
 * Monochrome GitTab brand glyph (`currentColor`).
 * Layered tab frame with an integrated Git branch fork and commit nodes.
 */
export function renderGitTabGlyph(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M5 7V6a2 2 0 0 1 2-2h3.5L12 6h5a2 2 0 0 1 2 2v1" />
      <rect x="3" y="8" width="18" height="12" rx="2.5" />
      <path d="M9.25 15.5v-3.25" />
      <path d="M9.25 15.5c0-2.1 5.5-1.2 5.5-3.25" />
      <circle cx="9.25" cy="16.75" r="1.25" fill="currentColor" stroke="none" />
      <circle cx="9.25" cy="11.25" r="1.25" fill="currentColor" stroke="none" />
      <circle cx="14.75" cy="11.25" r="1.25" fill="currentColor" stroke="none" />
    `,
    className,
  );
}

/* ── Workspaces & Tabs ─────────────────────────────────────────────────────── */

/** Layered overlapping workspace tabs for "All". */
export function renderAllWorkspacesIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M6.5 6.5V5.75A1.75 1.75 0 0 1 8.25 4h3.1l1.2 1.5h5.2a1.75 1.75 0 0 1 1.75 1.75v6.5A1.75 1.75 0 0 1 17.75 15.5H17" />
      <rect x="3.5" y="8.5" width="13.5" height="11" rx="2" />
      <path d="M3.5 12h13.5" />
      <path d="M7.5 8.5V12" />
    `,
    className,
  );
}

/** Tab frame with a crisp plus for creating a workspace. */
export function renderNewWorkspaceIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M4 9V7.5a2 2 0 0 1 2-2h3.5l1.5 2H18a2 2 0 0 1 2 2V17a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V9Z" />
      <path d="M12 10.5v5.5" />
      <path d="M9.25 13.25h5.5" />
    `,
    className,
  );
}

/** Precision sliders embedded over a workspace tab edge. */
export function renderManageWorkspacesIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M4 7.5h3" />
      <path d="M11 7.5h9" />
      <circle cx="9" cy="7.5" r="2" />
      <path d="M4 12.5h9" />
      <path d="M17 12.5h3" />
      <circle cx="15" cy="12.5" r="2" />
      <path d="M4 17.5h5" />
      <path d="M13 17.5h7" />
      <circle cx="11" cy="17.5" r="2" />
    `,
    className,
  );
}

/** Compact repository tab with a commit node (recent repositories list). */
export function renderRepoTabIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M3.5 8.5V7a2 2 0 0 1 2-2h3.25L10.5 7h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-13a2 2 0 0 1-2-2V8.5Z" />
      <path d="M3.5 10h17" />
      <circle cx="9.25" cy="14.5" r="1.5" />
      <path d="M10.75 14.5h4.75" />
    `,
    className,
  );
}

/* ── Repository Actions ────────────────────────────────────────────────────── */

/** Open folder carrying a subtle Git commit node. */
export function renderOpenRepoIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M3 17.5V6.5a2 2 0 0 1 2-2h4l1.75 2H17.5a2 2 0 0 1 2 2V10" />
      <path d="M3 17.5 5.1 11.4a2 2 0 0 1 1.9-1.4h12.2a1.75 1.75 0 0 1 1.65 2.33l-1.5 4.4A2 2 0 0 1 17.46 18H4.75A1.75 1.75 0 0 1 3 16.25" />
      <circle cx="12" cy="14" r="1.4" fill="currentColor" stroke="none" />
    `,
    className,
  );
}

/** Remote download arrow landing cleanly inside a repository tab. */
export function renderCloneRepoIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M12 3.5v8.5" />
      <path d="M8.5 8.75 12 12.25l3.5-3.5" />
      <path d="M4 14.25V17a2.5 2.5 0 0 0 2.5 2.5h11A2.5 2.5 0 0 0 20 17v-2.75" />
      <circle cx="8" cy="16.25" r="1" fill="currentColor" stroke="none" />
      <circle cx="16" cy="16.25" r="1" fill="currentColor" stroke="none" />
    `,
    className,
  );
}

/** Repository tab with an origin commit node and crisp plus badge. */
export function renderInitRepoIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M12.25 19H6a2.5 2.5 0 0 1-2.5-2.5V8a2 2 0 0 1 2-2h3.25L10.5 8h7.5a2 2 0 0 1 2 2v1.75" />
      <circle cx="8.75" cy="13.5" r="1.5" />
      <path d="M10.25 13.5H13" />
      <path d="M17.5 14v6" />
      <path d="M14.5 17h6" />
    `,
    className,
  );
}

/** Magnifying lens sweeping over repository branch nodes. */
export function renderScanReposIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <circle cx="10.75" cy="10.75" r="6.75" />
      <path d="M15.75 15.75 20.5 20.5" />
      <circle cx="9.25" cy="9.25" r="1.15" fill="currentColor" stroke="none" />
      <circle cx="12.5" cy="12.25" r="1.15" fill="currentColor" stroke="none" />
      <path d="M9.25 10.4c0 1.4 3.25.45 3.25 1.85" />
    `,
    className,
  );
}

/** Identity card / user-badge symbol for Profiles & Accounts. */
export function renderProfilesIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <rect x="3" y="5" width="18" height="14" rx="2.5" />
      <circle cx="9" cy="11" r="2" />
      <path d="M6 16c.5-1.5 1.7-2.25 3-2.25s2.5.75 3 2.25" />
      <path d="M14.5 10h3.5" />
      <path d="M14.5 13.5h2.5" />
    `,
    className,
  );
}

/* ── Remote & Toolbar Actions ──────────────────────────────────────────────── */

/** Orbital sync arrows wrapping a central Git commit node. */
export function renderFetchIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M19.5 10A7.75 7.75 0 0 0 6.2 6.4L4 8.5" />
      <path d="M4 4.75V8.5h3.75" />
      <path d="M4.5 14a7.75 7.75 0 0 0 13.3 3.6L20 15.5" />
      <path d="M20 19.25V15.5h-3.75" />
      <circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" />
    `,
    className,
  );
}

/** Downward remote pull arrow into a crisp repository base bar. */
export function renderPullIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M12 4v11" />
      <path d="M7.5 10.75 12 15.25l4.5-4.5" />
      <path d="M5 19.25h14" />
    `,
    className,
  );
}

/** Upward remote push arrow rising from a crisp repository base bar. */
export function renderPushIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M12 15.25V4.25" />
      <path d="M7.5 8.5 12 4l4.5 4.5" />
      <path d="M5 19.25h14" />
    `,
    className,
  );
}

/** Magnifying glass framed around a commit dot. */
export function renderSearchCommitsIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <circle cx="10.75" cy="10.75" r="6.75" />
      <path d="M15.75 15.75 20.5 20.5" />
      <path d="M8.5 10.75h4.5" />
      <circle cx="10.75" cy="10.75" r="1.4" fill="currentColor" stroke="none" />
    `,
    className,
  );
}

/** Command prompt frame (`>_`) for the Command Palette. */
export function renderCommandPaletteIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <rect x="3" y="4" width="18" height="16" rx="2.5" />
      <path d="M7.5 9.25 10.75 12l-3.25 2.75" />
      <path d="M12.75 14.75h3.75" />
    `,
    className,
  );
}

/** Tactile keyboard outline with balanced keycap pills. */
export function renderShortcutsIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <rect x="2.5" y="5" width="19" height="14" rx="2.5" />
      <path d="M6.5 9h1.25" />
      <path d="M11.35 9h1.25" />
      <path d="M16.25 9h1.25" />
      <path d="M6.5 12.25h1.25" />
      <path d="M11.35 12.25h1.25" />
      <path d="M16.25 12.25h1.25" />
      <path d="M8 15.5h8" />
    `,
    className,
  );
}

/** Precision 6-sided hexagonal nut/gear dial for Settings. */
export function renderSettingsIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M10.8 3.1a2.4 2.4 0 0 1 2.4 0l6.1 3.52a2.4 2.4 0 0 1 1.2 2.08v6.6a2.4 2.4 0 0 1-1.2 2.08l-6.1 3.52a2.4 2.4 0 0 1-2.4 0l-6.1-3.52a2.4 2.4 0 0 1-1.2-2.08V8.7a2.4 2.4 0 0 1 1.2-2.08L10.8 3.1Z" />
      <circle cx="12" cy="12" r="3.2" />
    `,
    className,
  );
}

/* ── Git Domain ────────────────────────────────────────────────────────────── */

/** Branch fork symbol matching the GitTab brand silhouette. */
export function renderBranchIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M7.5 16.5V7.5" />
      <path d="M7.5 16.5c0-4 9-2.8 9-8.5" />
      <circle cx="7.5" cy="18.25" r="2.25" />
      <circle cx="7.5" cy="5.75" r="2.25" />
      <circle cx="16.5" cy="5.75" r="2.25" />
    `,
    className,
  );
}

/** Converging branch merge symbol with three commit nodes. */
export function renderMergeIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M7.5 7.5v9" />
      <path d="M16.5 16.5c0-4-9-2.8-9-8.5" />
      <circle cx="7.5" cy="5.75" r="2.25" />
      <circle cx="7.5" cy="18.25" r="2.25" />
      <circle cx="16.5" cy="18.25" r="2.25" />
    `,
    className,
  );
}

/** Vertical Git trunk passing through a crisp commit node. */
export function renderCommitIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M12 3.5v5.5" />
      <path d="M12 15v5.5" />
      <circle cx="12" cy="12" r="3" />
    `,
    className,
  );
}

/** Angled Git tag label with a precision dot hole. */
export function renderTagIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M19.8 13.1 13.1 19.8a2 2 0 0 1-2.83 0L3.5 13V4.5a1 1 0 0 1 1-1H13l6.8 6.77a2 2 0 0 1 0 2.83Z" />
      <circle cx="8" cy="8" r="1.25" fill="currentColor" stroke="none" />
    `,
    className,
  );
}

/** Stacked stash archive tray with inward tuck arrow. */
export function renderStashIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <rect x="3.5" y="4.5" width="17" height="4.5" rx="1.5" />
      <path d="M5 9v9a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9" />
      <path d="M9.5 13.5h5" />
    `,
    className,
  );
}

/** Branching directory tabs representing Git worktrees. */
export function renderWorktreeIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M4.5 7.5V6a1.5 1.5 0 0 1 1.5-1.5h3l1.25 1.5h4.25a1.5 1.5 0 0 1 1.5 1.5v1" />
      <rect x="3" y="9" width="10.5" height="9" rx="1.75" />
      <path d="M13.5 13.5h4a2 2 0 0 1 2 2V17" />
      <circle cx="19.5" cy="18.25" r="1.5" />
      <circle cx="8.25" cy="13.5" r="1.25" fill="currentColor" stroke="none" />
    `,
    className,
  );
}

/** Four-point AI sparkle paired with a subtle minor star. */
export function renderSparklesIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M11 3.5l1.65 4.85L17.5 10l-4.85 1.65L11 16.5l-1.65-4.85L4.5 10l4.85-1.65L11 3.5Z" />
      <path d="M18.25 16v3.5" />
      <path d="M16.5 17.75H20" />
    `,
    className,
  );
}

/* ── Common Chrome & Action Controls ───────────────────────────────────────── */

/** Crisp close (×) symbol. */
export function renderCloseIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    `,
    className,
  );
}

/** Crisp plus (+) symbol. */
export function renderPlusIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    `,
    className,
  );
}

/** Crisp minus (−) symbol. */
export function renderMinusIcon(className?: string): TemplateResult {
  return renderIconSvg(html`<path d="M5 12h14" />`, className);
}

/** Crisp check (✓) symbol. */
export function renderCheckIcon(className?: string): TemplateResult {
  return renderIconSvg(html`<path d="M20 6 9.5 16.5 4.5 11.5" />`, className);
}

/** Right chevron for expandable rows and navigation. */
export function renderChevronRightIcon(className?: string): TemplateResult {
  return renderIconSvg(html`<path d="m9 18 6-6-6-6" />`, className);
}

/** Down chevron for dropdowns and menus. */
export function renderChevronDownIcon(className?: string): TemplateResult {
  return renderIconSvg(html`<path d="m6 9 6 6 6-6" />`, className);
}

/** Left chevron for paging and back controls. */
export function renderChevronLeftIcon(className?: string): TemplateResult {
  return renderIconSvg(html`<path d="m15 18-6-6 6-6" />`, className);
}

/** Left arrow for modal back navigation. */
export function renderArrowLeftIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M19 12H5" />
      <path d="m12 19-7-7 7-7" />
    `,
    className,
  );
}

/** Circular refresh arrow. */
export function renderRefreshIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M20.5 11a8.5 8.5 0 1 1-2.5-6l2.5 2.5" />
      <path d="M20.5 3.5v4h-4" />
    `,
    className,
  );
}

/** Architectural trash bin for delete actions. */
export function renderTrashIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M4 6.5h16" />
      <path d="M9.5 6.5V5a1.5 1.5 0 0 1 1.5-1.5h2A1.5 1.5 0 0 1 14.5 5v1.5" />
      <path d="M6.5 6.5l.8 12a2 2 0 0 0 2 1.85h5.4a2 2 0 0 0 2-1.85l.8-12" />
      <path d="M10.25 11v5" />
      <path d="M13.75 11v5" />
    `,
    className,
  );
}

/** Layered clipboard copy symbol. */
export function renderCopyIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <rect x="9" y="9" width="11.5" height="11.5" rx="2.25" />
      <path d="M5.5 15H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h8a2 2 0 0 1 2 2v.5" />
    `,
    className,
  );
}

/** Precision edit pencil inside frame hint. */
export function renderEditIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M11 4.5H5.5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V13" />
      <path d="M18.1 3.4a2 2 0 0 1 2.83 2.83L12 15.16l-3.75.92.92-3.75 8.93-8.93Z" />
    `,
    className,
  );
}

/** External link launch symbol. */
export function renderExternalLinkIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M14.5 4.5h5v5" />
      <path d="M19.5 4.5 10.5 13.5" />
      <path d="M18 13.5v4.5a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4.5" />
    `,
    className,
  );
}

/** Minimal terminal prompt (`>_`) symbol. */
export function renderTerminalIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="m4.5 17 5.5-5-5.5-5" />
      <path d="M12 17h7.5" />
    `,
    className,
  );
}

/** Clean folded document file symbol. */
export function renderFileIcon(className?: string): TemplateResult {
  return renderIconSvg(
    html`
      <path d="M14 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.5L14 3.5Z" />
      <path d="M14 3.5v5h5" />
    `,
    className,
  );
}
