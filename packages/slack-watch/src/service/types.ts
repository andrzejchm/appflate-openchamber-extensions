export type Config = {
  minIntervalMs: number;
  window: { fromMin: number; toMin: number } | null;
  days: number[] | null;
  timezone: string;
  ignoreOwn: boolean;
  ignoreBots: boolean;
  channels: string[];
  tokenFile: string;
};

export type ThreadRef = {
  channelId: string;
  threadTs: string;
  origin: string | null;
};

export type ThreadConfig = Config & { thread: ThreadRef; includeParent: boolean };

export type WaitArgs = Record<string, string | number | boolean>;

export type WaitState = {
  v: 1;
  lastPolledAt: number;
  cursor: number;
  since: number;
  seen: string[];
  token?: TokenRef;
};

// Where a wait reads its token, and whose token it was at start. Never the token itself: the host stores this state.
export type TokenRef = {
  file: string;
  teamId: string;
  userId: string;
  team: string;
};

export type Checkpoint = {
  cursor: number;
  seen: string[];
  updatedAt: number;
};

export type Conversation = {
  id: string;
  name: string;
  dm: boolean;
  mpim: boolean;
  userId: string | null;
};

export type Found = {
  ts: string;
  channelId: string;
  channelName: string;
  userId: string | null;
  username: string | null;
  bot: boolean;
  permalink: string;
  text: string;
};

export type SlackUser = {
  id: string;
  name: string;
  bot: boolean;
};

export type Message = {
  ts: string;
  at: string;
  conversationId: string;
  conversation: string;
  dm: boolean;
  authorId: string | null;
  author: string;
  permalink: string;
  text: string;
  parent?: true;
};
