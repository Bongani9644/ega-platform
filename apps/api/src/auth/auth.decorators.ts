import { createParamDecorator, SetMetadata, type ExecutionContext } from '@nestjs/common';
import type { RequestContext } from '../database/request-context';

export const IS_PUBLIC = 'ega:is_public';
export const REQUIRED_PERMISSIONS = 'ega:required_permissions';
export const NEEDS_ORG = 'ega:needs_org';

/** The route needs no sign-in (health checks, public configuration). */
export const Public = () => SetMetadata(IS_PUBLIC, true);

/** The route needs a signed-in user acting in an organisation workspace that grants every listed permission. */
export const RequirePermissions = (...permissions: string[]) => SetMetadata(REQUIRED_PERMISSIONS, permissions);

/** The route needs a signed-in user acting in an organisation workspace (any role). */
export const RequireOrg = () => SetMetadata(NEEDS_ORG, true);

export const Ctx = createParamDecorator((_: unknown, host: ExecutionContext): RequestContext => {
  return host.switchToHttp().getRequest().egaContext;
});
