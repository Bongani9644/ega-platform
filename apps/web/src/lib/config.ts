
/** Server-side settings for the web app. Read once; missing values fail loudly at first use. */
function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set. See .env.example.`);
  return v;
}

export const config = {
  get apiUrl() {
    return required('EGA_API_URL').replace(/\/$/, '');
  },
  get appUrl() {
    return required('APP_URL').replace(/\/$/, '');
  },
  get issuer() {
    return required('OIDC_ISSUER').replace(/\/$/, '');
  },
  get clientId() {
    return process.env.OIDC_CLIENT_ID ?? 'ega-web';
  },
  get sessionSecret() {
    const s = required('SESSION_SECRET');
    if (s.length < 32) throw new Error('SESSION_SECRET must be at least 32 characters.');
    return s;
  },
  get secureCookies() {
    return this.appUrl.startsWith('https://');
  },
};
