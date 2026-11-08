import { handleApi } from './worker/routes.js';
import type { Env } from './worker/platform.js';

const worker = {
  async fetch(request: Request, env: Env, executionContext?: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/api' || pathname.startsWith('/api/')) {
      return handleApi(request, env, executionContext);
    }
    return env.ASSETS.fetch(request);
  },
};

export default worker satisfies ExportedHandler<Env>;
