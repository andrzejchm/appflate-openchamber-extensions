import type { Conversation } from './types.ts';

export const conversationLabel = (conversation: Conversation, partnerName: string | null): string => {
  if (conversation.dm) return `DM @${partnerName ?? conversation.userId ?? conversation.id}`;
  return conversation.mpim ? `group DM ${conversation.name}` : `#${conversation.name}`;
};

export const matchesChannels = (entries: readonly string[], conversation: Conversation, partnerName: string | null): boolean => {
  if (entries.length === 0) return true;
  const names = [conversation.id, conversation.name, partnerName ?? ''].map((name) => name.toLowerCase());
  return entries.some((entry) => names.includes(entry));
};
