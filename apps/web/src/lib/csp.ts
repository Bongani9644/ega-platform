/**
 * The content security policy. Next.js needs inline scripts and styles for its bootstrap;
 * everything else is limited to this site, frames only to the audio and video hosts EGA Media
 * embeds from, and forms only to this site and (for sign-out) the identity provider.
 */
export function contentSecurityPolicy(opts: { dev: boolean; identityProvider?: string }) {
  let idp = '';
  try {
    if (opts.identityProvider) idp = ` ${new URL(opts.identityProvider).origin}`;
  } catch {
    idp = '';
  }
  return [
    "default-src 'self'",
    `script-src 'self' 'unsafe-inline'${opts.dev ? " 'unsafe-eval'" : ''}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    "connect-src 'self'",
    'frame-src https://www.youtube-nocookie.com https://player.vimeo.com https://open.spotify.com https://w.soundcloud.com',
    "frame-ancestors 'none'",
    `form-action 'self'${idp}`,
    "base-uri 'self'",
    "object-src 'none'",
  ].join('; ');
}
