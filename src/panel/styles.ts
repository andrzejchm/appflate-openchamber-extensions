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
.bd-title { font-weight: 500; line-height: 1.35; overflow-wrap: anywhere; }
.bd-next { color: var(--oc-muted); font-size: 12px; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.bd-session { display: flex; align-items: center; gap: 6px; font-size: 12px; }
.bd-dot { width: 8px; height: 8px; border-radius: 50%; flex: none; background: var(--oc-muted); }
.bd-dot.is-success { background: var(--oc-success); }
.bd-dot.is-warning { background: var(--oc-warning); }
.bd-dot.is-pulse { animation: bd-pulse 1.6s ease-in-out infinite; }
@keyframes bd-pulse { 50% { opacity: .35; } }
.bd-chip { border: 1px solid var(--oc-border); border-radius: 999px; padding: 0 6px; font-size: 11px; color: var(--oc-muted); }
.bd-backdrop { position: fixed; inset: 0; background: rgba(0,0,0,.4); display: flex; justify-content: flex-end; z-index: 10; }
.bd-sheet { width: min(680px, 100%); height: 100%; overflow-y: auto; background: var(--oc-bg); border-left: 1px solid var(--oc-border); box-sizing: border-box; outline: none; box-shadow: -12px 0 32px rgba(0,0,0,.25); }
.bd-sheet-body { display: flex; flex-direction: column; gap: 22px; padding: 0 24px 32px; }
.bd-sheet-head { position: sticky; top: 0; z-index: 1; margin: 0 -24px; padding: 16px 24px 14px; background: color-mix(in srgb, var(--tone) 6%, var(--oc-bg)); border-bottom: 1px solid var(--oc-border); border-top: 3px solid var(--tone); display: flex; flex-direction: column; gap: 8px; }
.bd-sheet-top { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.bd-status-pill { background: color-mix(in srgb, var(--tone) 18%, transparent); color: var(--tone-text); border-radius: 999px; padding: 1px 8px; font-weight: 600; }
.bd-sheet-title { margin: 0; font-size: 18px; font-weight: 600; line-height: 1.35; overflow-wrap: anywhere; }
.bd-close { background: none; border: none; color: var(--oc-muted); font-size: 22px; cursor: pointer; line-height: 1; padding: 0 4px; border-radius: 6px; }
.bd-close:hover { background: var(--oc-hover); color: var(--oc-fg); }
.bd-row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
.bd-status-box { display: flex; flex-direction: column; gap: 12px; padding: 14px 16px; background: var(--oc-muted-surface); border: 1px solid var(--oc-border); border-radius: var(--oc-radius); }
.bd-status-row { justify-content: space-between; }
.bd-next-box { display: flex; flex-direction: column; gap: 4px; padding-left: 10px; border-left: 3px solid var(--oc-primary); }
.bd-next-box .md { font-size: 14px; font-weight: 500; }
.bd-workers { display: flex; flex-wrap: wrap; gap: 6px; }
.bd-worker { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; background: var(--oc-elevated); border: 1px solid var(--oc-border); border-radius: 999px; padding: 3px 10px; font: inherit; font-size: 12px; color: var(--oc-fg); cursor: pointer; }
.bd-worker:hover { background: var(--oc-hover); }
.bd-worker-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 260px; }
.bd-section { display: flex; flex-direction: column; gap: 10px; }
.bd-section h3 { margin: 0; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .06em; color: var(--oc-muted); display: flex; align-items: center; gap: 2px; }
.bd-link { background: none; border: none; padding: 0; font: inherit; color: var(--oc-primary-text); cursor: pointer; text-align: left; }
.bd-link:hover { text-decoration: underline; }
.bd-deps { display: flex; flex-direction: column; border: 1px solid var(--oc-border); border-radius: var(--oc-radius); overflow: hidden; }
.bd-dep { display: flex; gap: 10px; align-items: baseline; padding: 7px 12px; background: none; border: none; border-top: 1px solid var(--oc-border); font: inherit; color: var(--oc-fg); text-align: left; cursor: pointer; }
.bd-dep:first-child { border-top: none; }
.bd-dep:hover { background: var(--oc-hover); }
.bd-dep.is-closed .bd-dep-title { color: var(--oc-muted); text-decoration: line-through; }
.bd-dep-title { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.bd-id { font-family: var(--oc-mono); font-size: .92em; color: var(--oc-muted); }
.bd-status { font-size: 11px; border-radius: 4px; padding: 0 5px; flex: none; background: var(--oc-muted-surface); color: var(--oc-muted); }
.bd-status.is-closed { color: var(--oc-success-text); background: color-mix(in srgb, var(--oc-success) 14%, transparent); }
.bd-status.is-in_progress { color: var(--oc-info-text); background: color-mix(in srgb, var(--oc-info) 14%, transparent); }
.bd-status.is-blocked { color: var(--oc-error-text); background: color-mix(in srgb, var(--oc-error) 14%, transparent); }
.bd-copy { background: none; border: none; padding: 0 2px; cursor: pointer; border-radius: 4px; }
.bd-copy:hover { background: var(--oc-hover); color: var(--oc-fg); }
.bd-chip.is-stale { color: var(--oc-warning-text); border-color: color-mix(in srgb, var(--oc-warning) 45%, transparent); }
.bd-chip.is-blocking { color: var(--oc-error-text); border-color: color-mix(in srgb, var(--oc-error) 45%, transparent); }
.bd-new-dot { width: 7px; height: 7px; border-radius: 50%; background: var(--oc-primary); flex: none; }
.bd-card.is-changed { box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--oc-primary) 55%, transparent); }
.bd-delegate-text { flex: 1; min-width: 0; font-size: 12px; color: var(--oc-muted); }
.bd-waits { font-size: 12px; color: var(--oc-muted); }
.bd-changed { display: flex; align-items: center; gap: 8px; padding: 4px 12px; font-size: 12px; color: var(--oc-muted); }
.bd-changed[hidden] { display: none; }
.bd-chip.is-complete { color: var(--oc-success-text); border-color: color-mix(in srgb, var(--oc-success) 45%, transparent); }
.bd-composer { display: flex; flex-direction: column; gap: 8px; }
.bd-input { width: 100%; box-sizing: border-box; resize: vertical; min-height: 64px; font: inherit; font-size: 13.5px; color: var(--oc-fg); background: var(--oc-elevated); border: 1px solid var(--oc-border); border-radius: var(--oc-radius); padding: 8px 10px; }
.bd-input:focus { outline: none; border-color: var(--oc-primary); }
.bd-composer-foot { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
.bd-composer-status { flex: 1; min-width: 0; font-size: 12px; color: var(--oc-muted); }
.bd-thread { display: flex; flex-direction: column; gap: 10px; }
.bd-comment { display: flex; flex-direction: column; gap: 8px; padding: 12px 14px; background: var(--oc-elevated); border: 1px solid var(--oc-border); border-radius: var(--oc-radius); }
.bd-comment-head { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--oc-muted); min-width: 0; }
.bd-avatar { width: 20px; height: 20px; flex: none; border-radius: 50%; display: grid; place-items: center; font-size: 10px; font-weight: 700; background: var(--oc-muted-surface); color: var(--oc-fg); }
.bd-avatar.is-agent { background: color-mix(in srgb, var(--oc-primary) 22%, transparent); color: var(--oc-primary-text); }
.bd-author { font-weight: 600; color: var(--oc-fg); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
.bd-author.bd-link { color: var(--oc-fg); }
.bd-when { margin-left: auto; flex: none; }
.bd-more-toggle { align-self: flex-start; background: none; border: none; padding: 0; font: inherit; font-size: 12px; color: var(--oc-primary-text); cursor: pointer; }
.md { font-size: 13.5px; line-height: 1.6; overflow-wrap: anywhere; display: flex; flex-direction: column; gap: 8px; }
.md > * { margin: 0; }
.md.is-clamped { max-height: 11.5em; overflow: hidden; -webkit-mask-image: linear-gradient(#000 65%, transparent); mask-image: linear-gradient(#000 65%, transparent); }
.md-h { font-weight: 600; margin-top: 4px; }
.md-h1 { font-size: 16px; } .md-h2 { font-size: 15px; } .md-h3 { font-size: 13.5px; }
.md-list { margin: 0; padding-left: 20px; display: flex; flex-direction: column; gap: 3px; }
.md-list .md-list { margin-top: 3px; }
.md-list li::marker { color: var(--oc-muted); }
.md-task { list-style: none; margin-left: -18px; display: flex; gap: 8px; align-items: baseline; }
.md-check { width: 13px; height: 13px; flex: none; border: 1.5px solid var(--oc-border); border-radius: 3px; font-size: 10px; line-height: 12px; text-align: center; transform: translateY(2px); }
.md-task.is-done .md-check { background: var(--oc-success); border-color: var(--oc-success); color: var(--oc-bg); }
.md-task.is-done > span:last-child { color: var(--oc-muted); text-decoration: line-through; }
.md-code { font-family: var(--oc-mono); font-size: .88em; background: var(--oc-muted-surface); border: 1px solid var(--oc-border); border-radius: 4px; padding: 0 4px; }
.md-pre { font-family: var(--oc-mono); font-size: 12px; line-height: 1.5; background: var(--oc-muted-surface); border: 1px solid var(--oc-border); border-radius: 6px; padding: 10px 12px; overflow-x: auto; white-space: pre; }
.md-quote { border-left: 3px solid var(--oc-border); padding-left: 12px; color: var(--oc-muted); display: flex; flex-direction: column; gap: 6px; }
.md-rule { border: none; border-top: 1px solid var(--oc-border); }
.md-link { color: var(--oc-primary-text); text-decoration: none; border-bottom: 1px solid color-mix(in srgb, var(--oc-primary-text) 35%, transparent); }
.md-link:hover { border-bottom-color: currentColor; }
.md-ref { font: inherit; font-size: .9em; cursor: pointer; border-radius: 4px; padding: 0 5px; border: 1px solid transparent; }
.md-ref.is-bead { font-family: var(--oc-mono); background: color-mix(in srgb, var(--oc-info) 12%, transparent); color: var(--oc-info-text); }
.md-ref.is-session { background: color-mix(in srgb, var(--oc-primary) 12%, transparent); color: var(--oc-primary-text); max-width: 240px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; vertical-align: bottom; }
.md-ref:hover { border-color: currentColor; }
.md-label { display: block; margin-bottom: 2px; font-size: 11px; font-weight: 600; text-transform: uppercase; letter-spacing: .04em; color: var(--oc-muted); }
.md-field { margin: 0 0 10px; }
.md-field-value { overflow-wrap: anywhere; }
.md-table { overflow-x: auto; }
.md-table table { border-collapse: collapse; font-size: 12.5px; }
.md-table th, .md-table td { border: 1px solid var(--oc-border); padding: 4px 8px; text-align: left; vertical-align: top; }
.md-table th { background: var(--oc-muted-surface); font-weight: 600; }
.bd-center { display: flex; justify-content: center; padding: 40px 0; }
.bd-tabs { overflow-x: auto; }
@media (max-width: 640px) {
  .bd { padding: 8px 8px 0; }
  .bd-backdrop { background: none; }
  .bd-sheet { border-left: none; box-shadow: none; }
  .bd-sheet-body { padding: 0 14px 24px; }
  .bd-sheet-head { margin: 0 -14px; padding: 12px 14px; }
}
`;

export const injectStyles = (): void => {
  const style = document.createElement('style');
  style.textContent = CSS;
  document.head.append(style);
};
