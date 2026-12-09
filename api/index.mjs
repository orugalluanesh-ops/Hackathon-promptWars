import app from '../server/dist/app.mjs';

export default function handler(req, res) {
  const url = new URL(req.url || '/', 'http://localhost');
  const vpath = url.searchParams.get('__vpath');
  if (vpath !== null) {
    url.searchParams.delete('__vpath');
    const qs = url.searchParams.toString();
    req.url = `/api/${vpath}${qs ? `?${qs}` : ''}`;
  }
  return app(req, res);
}
