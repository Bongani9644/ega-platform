import { CanActivate, ExecutionContext, HttpException, HttpStatus, Inject, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ENV, type Env } from '../config/env';

export const RATE_LIMIT = 'ega:rate_limit';
/** A tighter limit for one route: at most `limit` calls per `windowSeconds`, per person (or per address when signed out). */
export const RateLimit = (limit: number, windowSeconds: number) => SetMetadata(RATE_LIMIT, { limit, windowSeconds });

/** Defaults for every route, per person when signed in and per address otherwise. */
export const DEFAULT_LIMITS = { signedIn: { limit: 600, windowSeconds: 60 }, anonymous: { limit: 120, windowSeconds: 60 } };

/**
 * Fixed-window counters kept in memory. With several API instances, each keeps its own counts,
 * so the effective limit is multiplied by the number of instances; a shared store (for example
 * Redis) can replace this class behind the same interface when the platform is scaled out.
 */
export class RateCounter {
  private readonly windows = new Map<string, { start: number; count: number }>();
  constructor(private readonly now: () => number = Date.now) {}

  hit(key: string, limit: number, windowSeconds: number): { allowed: boolean; retryAfter: number } {
    const t = this.now();
    const w = this.windows.get(key);
    if (!w || t - w.start >= windowSeconds * 1000) {
      this.windows.set(key, { start: t, count: 1 });
      if (this.windows.size > 100_000) this.sweep(t);
      return { allowed: true, retryAfter: 0 };
    }
    w.count++;
    return { allowed: w.count <= limit, retryAfter: Math.ceil((w.start + windowSeconds * 1000 - t) / 1000) };
  }

  private sweep(t: number) {
    for (const [k, w] of this.windows) if (t - w.start > 86_400_000) this.windows.delete(k);
  }
}

export const RATE_COUNTER = Symbol('RATE_COUNTER');

/** Runs after the auth guard, so signed-in requests are counted per person. */
@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @Inject(ENV) private readonly env: Env,
    @Inject(RATE_COUNTER) private readonly counter: RateCounter,
  ) {}

  canActivate(context: ExecutionContext): boolean {
    const flag = this.env.RATE_LIMIT_ENABLED;
    if (!(flag ? flag === 'true' : this.env.NODE_ENV !== 'test')) return true;
    const req = context.switchToHttp().getRequest();
    const res = context.switchToHttp().getResponse();
    const who: string = req.egaContext?.userId ? `u:${req.egaContext.userId}` : `ip:${req.ip ?? req.socket?.remoteAddress ?? 'unknown'}`;
    const checks: { key: string; limit: number; windowSeconds: number }[] = [];
    const base = req.egaContext?.userId ? DEFAULT_LIMITS.signedIn : DEFAULT_LIMITS.anonymous;
    checks.push({ key: `all:${who}`, ...base });
    const route = this.reflector.getAllAndOverride<{ limit: number; windowSeconds: number }>(RATE_LIMIT, [context.getHandler(), context.getClass()]);
    if (route) checks.push({ key: `${context.getClass().name}.${context.getHandler().name}:${who}`, ...route });
    for (const c of checks) {
      const r = this.counter.hit(c.key, c.limit, c.windowSeconds);
      if (!r.allowed) {
        res.setHeader('Retry-After', String(r.retryAfter));
        throw new HttpException({ error: { code: 'rate_limited', message: `Too many requests. Try again in ${r.retryAfter} seconds.` } }, HttpStatus.TOO_MANY_REQUESTS);
      }
    }
    return true;
  }
}
