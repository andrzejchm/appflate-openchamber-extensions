const CSS = `
html, body { margin: 0; height: 100%; background: var(--oc-bg); color: var(--oc-fg); font-family: var(--oc-font); font-size: 13px; }
#root { height: 100%; }
.bd { display: flex; flex-direction: column; height: 100%; box-sizing: border-box; padding: 12px 12px 0; gap: 10px; }
.bd-toolbar { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
.bd-project { min-width: 200px; }
.bd-search { flex: 1 1 200px; max-width: 320px; }
.bd-updated { margin-left: auto; color: var(--oc-muted); font-size: 12px; }
.bd-board { flex: 1; min-height: 0; overflow: auto; padding-bottom: 12px; }
.bd-columns { display: flex; gap: 10px; align-items: flex-start; min-height: 100%; }
.bd-column { flex: 0 0 272px; display: flex; flex-direction: column; max-height: 100%; background: var(--oc-muted-surface); border-radius: var(--oc-radius); }
.bd-column.is-collapsed { flex-basis: 150px; }
.bd-column-head { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 8px 10px; font-weight: 600; }
.bd-count { color: var(--oc-muted); font-weight: 400; margin-left: 4px; }
.bd-toggle { background: none; border: none; color: var(--oc-primary-text); cursor: pointer; font: inherit; padding: 0; }
.bd-cards { display: flex; flex-direction: column; gap: 6px; padding: 0 8px 8px; overflow-y: auto; }
.bd-single { display: flex; flex-direction: column; gap: 6px; }
.bd-none { color: var(--oc-muted); padding: 4px 2px 8px; }
.bd-more { color: var(--oc-muted); font-size: 12px; padding: 2px 2px 6px; }
.bd-card { background: var(--oc-elevated); color: var(--oc-elevated-fg); border: 1px solid var(--oc-border); border-radius: var(--oc-radius); padding: 8px 10px; cursor: pointer; display: flex; flex-direction: column; gap: 4px; text-align: left; font: inherit; }
.bd-card:hover { background: var(--oc-hover); }
.bd-card:focus-visible { outline: 2px solid var(--oc-focus); outline-offset: 1px; }
.tone-success { --tone: var(--oc-success); --tone-text: var(--oc-success-text); }
.tone-warning { --tone: var(--oc-warning); --tone-text: var(--oc-warning-text); }
.tone-error { --tone: var(--oc-error); --tone-text: var(--oc-error-text); }
.tone-info { --tone: var(--oc-info); --tone-text: var(--oc-info-text); }
.tone-muted { --tone: var(--oc-subtle); --tone-text: var(--oc-muted); }
.bd-column { background: color-mix(in srgb, var(--tone) 7%, var(--oc-muted-surface)); border-top: 3px solid var(--tone); }
.bd-column-name { display: inline-flex; align-items: center; gap: 6px; color: var(--tone-text); }
.bd-swatch { width: 8px; height: 8px; border-radius: 2px; background: var(--tone); }
.bd-card { border-left: 3px solid var(--tone); }
.bd-card:hover { background: color-mix(in srgb, var(--tone) 8%, var(--oc-elevated)); }
.bd-prio { border-radius: 4px; padding: 0 4px; font-weight: 600; }
.bd-prio.is-p0 { background: color-mix(in srgb, var(--oc-error) 18%, transparent); color: var(--oc-error-text); }
.bd-prio.is-p1 { background: color-mix(in srgb, var(--oc-warning) 18%, transparent); color: var(--oc-warning-text); }
.bd-chip.is-decision { border-color: var(--oc-warning); color: var(--oc-warning-text); }
.bd-focus { display: flex; align-items: center; }
.bd-columns.is-focus .bd-column { flex: 1 1 272px; max-width: 480px; }
.bd-meta { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; color: var(--oc-muted); font-size: 11px; }
.bd-id { font-family: var(--oc-mono); }
.bd-title { font-weight: 500; line-height: 1.35; overflow-wrap: anywhere; }
.bd-next { color: var(--oc-muted); font-size: 12px; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.bd-session { display: flex; align-items: center; gap: 6px; font-size: 12px; }
.bd-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--oc-muted); }
.bd-dot.is-success { background: var(--oc-success); }
.bd-dot.is-warning { background: var(--oc-warning); }
.bd-dot.is-pulse { animation: bd-pulse 1.6s ease-in-out infinite; }
@keyframes bd-pulse { 50% { opacity: .35; } }
.bd-chip { border: 1px solid var(--oc-border); border-radius: 999px; padding: 0 6px; font-size: 11px; color: var(--oc-muted); }
.bd-backdrop { position: fixed; inset: 0; background: rgba(0,0,0,.35); display: flex; justify-content: flex-end; z-index: 10; }
.bd-sheet { width: min(560px, 100%); height: 100%; overflow-y: auto; background: var(--oc-bg); border-left: 1px solid var(--oc-border); box-sizing: border-box; padding: 16px; display: flex; flex-direction: column; gap: 14px; outline: none; }
.bd-sheet-head { display: flex; gap: 10px; align-items: flex-start; justify-content: space-between; }
.bd-sheet-title { margin: 0; font-size: 16px; line-height: 1.35; overflow-wrap: anywhere; }
.bd-close { background: none; border: none; color: var(--oc-muted); font-size: 20px; cursor: pointer; line-height: 1; padding: 0 4px; }
.bd-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.bd-section { display: flex; flex-direction: column; gap: 6px; }
.bd-section h3 { margin: 0; font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: var(--oc-muted); }
.bd-text { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.45; margin: 0; }
.bd-link { background: none; border: none; padding: 0; font: inherit; color: var(--oc-primary-text); cursor: pointer; text-align: left; }
.bd-dep { display: flex; gap: 6px; align-items: baseline; }
.bd-comment { border-top: 1px solid var(--oc-border); padding-top: 8px; display: flex; flex-direction: column; gap: 4px; }
.bd-comment-head { color: var(--oc-muted); font-size: 12px; }
.bd-worker { display: flex; align-items: center; gap: 8px; }
.bd-center { display: flex; justify-content: center; padding: 40px 0; }
.bd-tabs { overflow-x: auto; }
@media (max-width: 640px) {
  .bd { padding: 8px 8px 0; }
  .bd-backdrop { background: none; }
  .bd-sheet { border-left: none; }
}
`;

export const injectStyles = (): void => {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
};
