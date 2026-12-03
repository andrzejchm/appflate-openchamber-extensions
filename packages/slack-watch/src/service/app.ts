import { readWaitCheckRequest, readWaitStartRequest, type GuestWaitCheckOutcome } from '@openchamber/sdk';
import { SlackError } from './slack.ts';
import { checkThread, startThread } from './thread-watch.ts';
import { checkWait, startWait, type Deps } from './watch.ts';

type Route = 'channel' | 'thread';

export const ROUTES: Record<string, Route> = {
  'new-messages': 'channel',
  thread: 'thread',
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
      const { args, session } = request.wait;
      const directory = session?.directory ?? null;
      return [200, route === 'channel' ? await startWait(deps, args, directory) : await startThread(deps, args, directory)];
    }

    if (method === 'POST' && path === '/waits/check') {
      const request = readWaitCheckRequest(body);
      if (request === null) return [400, { message: 'Not a wait check request' }];
      const results: GuestWaitCheckOutcome[] = [];
      try {
        for (const wait of request.waits) {
          const route = routeOf(wait.type);
          if (route === undefined) continue;
          results.push(route === 'channel' ? await checkWait(deps, wait) : await checkThread(deps, wait));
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
