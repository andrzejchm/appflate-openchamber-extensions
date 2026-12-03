import type { Workspace } from './types.ts';

export const STIKKY: Workspace = { id: 'stikky', name: 'Stikky', tokenSetting: 'slack-token', tokenLabel: 'Slack user token' };
export const AURORA: Workspace = { id: 'aurora', name: 'Aurora', tokenSetting: 'aurora-slack-token', tokenLabel: 'Aurora Slack user token' };

export const needsToken = (workspace: Workspace): string => `Paste the ${workspace.tokenLabel} (xoxp-…) in the ${workspace.tokenLabel} setting.`;
