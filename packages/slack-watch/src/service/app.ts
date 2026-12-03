import { readWaitCheckRequest, readWaitStartRequest, type GuestWaitCheckOutcome } from '@openchamber/sdk';
import { SlackError } from './slack.ts';
import { checkThread, startThread } from './thread-watch.ts';
import { checkWait, startWait, type Deps } from './watch.ts';
import { AURORA, STIKKY } from './workspace.ts';
import type { Workspace } from './types.ts';

type Route = { kind: 'channel' | 'thread'; workspace: Workspace };

export const ROUTES: Record<string, Route> = {
  'new-messages': { kind: 'channel', workspace: STIKKY },
  thread: { kind: 'thread', workspace: STIKKY },
  'aurora-new-messages': { kind: 'channel', workspace: AURORA },
  'aurora-thread': { kind: 'thread', workspace: AURORA },
};

const routeOf = (type: string): Route | undefined => (Object.hasOwn(ROUTES, type) ? ROUTES[type] : undefined);

export type Reply = [number, unknown];

export type App = {
  handle(method: string, path: string, body: string): Promise<Reply>;
};

const failure = (e: unknown): Reply => {
  const message = e instanceof Error ? e.message : String(e);
  return [e instanceof SlackError && e.code === 'ratelimited' ? 429 : 502, { message }];
};

export const createApp = (deps: Deps): App => ({
  handle: async (method, path, body) => {
    if (method === 'GET' && path === '/health') return [200, { ok: true }];

    if (method === 'POST' && path === '/waits/start') {
      const request = readWaitStartRequest(body);
      if (request === null) return [400, { message: 'Not a wait start request' }];
      const route = routeOf(request.wait.type);
      if (route === undefined) return [200, { ok: false, error: `Unknown wait type ${request.wait.type}` }];
      const scoped = { ...deps, workspace: route.workspace };
      return [200, route.kind === 'channel' ? await startWait(scoped, request.wait.args) : await startThread(scoped, request.wait.args)];
    }

    if (method === 'POST' && path === '/waits/check') {
      const request = readWaitCheckRequest(body);
      if (request === null) return [400, { message: 'Not a wait check request' }];
      const results: GuestWaitCheckOutcome[] = [];
      try {
        for (const wait of request.waits) {
          const route = routeOf(wait.type);
          if (route === undefined) continue;
          const scoped = { ...deps, workspace: route.workspace };
          results.push(route.kind === 'channel' ? await checkWait(scoped, wait) : await checkThread(scoped, wait));
        }
      } catch (e) {
        deps.log(`slack-watch: check failed: ${e instanceof Error ? e.message : String(e)}`);
        return failure(e);
      }
      return [200, { results }];
    }

    return [404, { message: 'Not found' }];
  },
});
