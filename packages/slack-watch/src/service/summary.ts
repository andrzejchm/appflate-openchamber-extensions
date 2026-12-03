import type { Message } from './types.ts';

export const SUMMARY_MAX = 2000;
export const LINE_TEXT_MAX = 120;
const HEADER_CONVERSATIONS = 5;

export const mentionedUserIds = (text: string): string[] => [...new Set([...text.matchAll(/<@([UW][A-Z0-9]+)(?:\|[^>]*)?>/g)].map((match) => match[1] ?? ''))];

// Turns Slack's mrkdwn markup into plain text. Mentions resolve through `names` when the id is known.
export const cleanText = (raw: string, names: ReadonlyMap<string, string> = new Map()): string => raw
  .replace(/<@([UW][A-Z0-9]+)(?:\|([^>]*))?>/g, (_all, id: string, label?: string) => `@${names.get(id) ?? (label || id)}`)
  .replace(/<#[A-Z0-9]+\|([^>]+)>/g, '#$1')
  .replace(/<#([A-Z0-9]+)>/g, '#$1')
  .replace(/<!subteam\^[A-Z0-9]+\|([^>]+)>/g, '$1')
  .replace(/<!(here|channel|everyone)(?:\|[^>]*)?>/g, '@$1')
  .replace(/<!date\^[^|>]*\|([^>]+)>/g, '$1')
  .replace(/<(?:mailto:|https?:\/\/|tel:)[^|>]*\|([^>]+)>/g, '$1')
  .replace(/<((?:mailto:|https?:\/\/|tel:)[^>]+)>/g, '$1')
  .replace(/&lt;/g, '<')
  .replace(/&gt;/g, '>')
  .replace(/&amp;/g, '&');

export const oneLine = (text: string, max: number): string => {
  const flat = text.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
  return flat.length <= max ? flat : `${flat.slice(0, max - 1).trimEnd()}…`;
};

const plural = (count: number, word: string): string => `${count} ${word}${count === 1 ? '' : 's'}`;

export const channelHeader = (messages: Message[], capped: boolean, workspace: string): string => {
  const counts = new Map<string, number>();
  for (const message of messages) counts.set(message.conversation, (counts.get(message.conversation) ?? 0) + 1);
  const ranked = [...counts].sort((a, b) => b[1] - a[1]);
  const shown = ranked.slice(0, HEADER_CONVERSATIONS).map(([name, count]) => `${name} ${count}`);
  const rest = ranked.length - shown.length;
  const where = `${shown.join(', ')}${rest > 0 ? `, +${rest} more` : ''}`;
  const limit = capped ? ' The search limit was reached, so the oldest new messages may be missing.' : '';
  return `${plural(messages.length, 'new Slack message')} in ${plural(counts.size, 'conversation')} (${where}) in the ${workspace} Slack workspace.${limit}`;
};

export const threadHeader = (messages: Message[], threadTs: string, capped: boolean, workspace: string): string => {
  const replies = messages.filter((message) => message.parent !== true);
  const where = messages[0]?.conversation ?? 'a conversation';
  const limit = capped ? ' The reply limit was reached, so the oldest new replies may be missing.' : '';
  const root = messages.some((message) => message.parent === true) ? ' The thread root is listed first.' : '';
  return `${replies.length} new ${replies.length === 1 ? 'reply' : 'replies'} in the Slack thread ${threadTs} in ${where} in the ${workspace} Slack workspace.${root}${limit}`;
};

export const messageLine = (message: Message): string => (
  `- ${oneLine(message.conversation, 60)} | ${oneLine(message.author, 40)} | ${message.permalink} | ${oneLine(`${message.parent === true ? '[thread root] ' : ''}${message.text}`, LINE_TEXT_MAX) || '(no text)'}`
);

// A report of what arrived, never an instruction: the host wraps it in its own envelope and caps it at 2000 characters.
export const buildSummary = (messages: Message[], filePath: string, headline: string): string => {
  const head = [headline, `Full list as JSON (ts, conversation, author, permalink, full text): ${filePath}`];
  let used = head.join('\n').length;
  const lines: string[] = [];
  for (const [index, message] of messages.entries()) {
    const line = messageLine(message);
    const reserve = index < messages.length - 1 ? `\n+${messages.length} more in the file`.length : 0;
    if (used + 1 + line.length + reserve > SUMMARY_MAX) break;
    lines.push(line);
    used += 1 + line.length;
  }
  const hidden = messages.length - lines.length;
  const out = [...head, ...lines, ...(hidden > 0 ? [`+${hidden} more in the file`] : [])].join('\n');
  return out.length <= SUMMARY_MAX ? out : out.slice(0, SUMMARY_MAX);
};
