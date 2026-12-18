/**
 * Embeds audio or video only from known hosts (YouTube, Vimeo, Spotify, SoundCloud), using their
 * privacy-friendlier embed addresses. Any other link is shown as a plain "Listen" or "Watch" link.
 */
export function embedUrl(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (u.protocol !== 'https:') return null;
  const host = u.hostname.replace(/^www\./, '');
  const id = (s: string | null | undefined) => (s && /^[A-Za-z0-9_-]{6,64}$/.test(s) ? s : null);
  if (host === 'youtube.com' || host === 'm.youtube.com') {
    const v = id(u.searchParams.get('v'));
    return v ? `https://www.youtube-nocookie.com/embed/${v}` : null;
  }
  if (host === 'youtu.be') {
    const v = id(u.pathname.slice(1));
    return v ? `https://www.youtube-nocookie.com/embed/${v}` : null;
  }
  if (host === 'vimeo.com') {
    const v = /^\/(\d{4,12})$/.exec(u.pathname)?.[1];
    return v ? `https://player.vimeo.com/video/${v}?dnt=1` : null;
  }
  if (host === 'open.spotify.com') {
    const m = /^\/(episode|show)\/([A-Za-z0-9]{10,40})$/.exec(u.pathname);
    return m ? `https://open.spotify.com/embed/${m[1]}/${m[2]}` : null;
  }
  if (host === 'soundcloud.com') return `https://w.soundcloud.com/player/?url=${encodeURIComponent(u.toString())}`;
  return null;
}

export function MediaEmbed({ url, title, kind }: { url: string; title: string; kind: string }) {
  const src = embedUrl(url);
  const audio = src?.includes('spotify') || src?.includes('soundcloud');
  if (!src) {
    return <a className="btn btn-primary" href={url} rel="noopener noreferrer" target="_blank">{kind === 'video' ? 'Watch' : 'Listen'} on the host&apos;s site</a>;
  }
  return (
    <div className="embed" style={audio ? { aspectRatio: 'auto', height: 232 } : undefined}>
      <iframe src={src} title={title} loading="lazy" allow="encrypted-media; picture-in-picture; fullscreen" referrerPolicy="strict-origin-when-cross-origin" sandbox="allow-scripts allow-same-origin allow-presentation allow-popups" />
    </div>
  );
}
