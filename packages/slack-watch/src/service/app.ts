import { readWaitCheckRequest, readWaitStartRequest, type GuestWaitCheckOutcome } from '@openchamber/sdk';
import { SlackError } from './slack.ts';
import { checkWait, startWait, type Deps } from './watch.ts';

export const WAIT_TYPE = 'new-messages';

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
      if (request.wait.type !== WAIT_TYPE) return [200, { ok: false, error: `Unknown wait type ${request.wait.type}` }];
      return [200, await startWait(deps, request.wait.args)];
    }

    if (method === 'POST' && path === '/waits/check') {
      const request = readWaitCheckRequest(body);
      if (request === null) return [400, { message: 'Not a wait check request' }];
      const results: GuestWaitCheckOutcome[] = [];
      try {
        for (const wait of request.waits) {
          if (wait.type !== WAIT_TYPE) continue;
          results.push(await checkWait(deps, wait));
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
