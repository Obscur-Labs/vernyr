import axios from 'axios';
import { apiUrl } from './config';
import { human, needsHuman } from './human';

/** The Super Admin signs in on a page of their own. */
export const loginPath = () => {
  const at = window.location.pathname;
  return (localStorage.getItem('crm_door') === 'super' ? '/super' : '/login') + (at.startsWith('/console') ? `?next=${encodeURIComponent(at)}` : '');
};
/** Where to go after signing in: only a console page may be asked for, any other value is ignored. */
export const afterLogin = (fallback: string) => {
  const next = new URLSearchParams(window.location.search).get('next') ?? '';
  return /^\/console(\/[a-z-]+)?$/.test(next) ? next : fallback;
};

const api = axios.create({
  baseURL: apiUrl,
  headers: { 'Content-Type': 'application/json' },
});

api.interceptors.request.use(async config => {
  if (typeof window !== 'undefined') {
    const token = localStorage.getItem('crm_token');
    if (token) config.headers.Authorization = `Bearer ${token}`;
  }
  if (config.method === 'post' && needsHuman(config.url)) config.headers['X-Human'] = await human();
  return config;
});

api.interceptors.response.use(
  res => res,
  err => {
    // a wrong password or code is a 401 too: the sign-in screens show it instead of reloading
    const signIn = /^\/auth\/(login|super|otp|forgot|reset|register-student|signup)/.test(String(err.config?.url ?? ''));
    if (err.response?.status === 401 && typeof window !== 'undefined' && !signIn) {
      localStorage.removeItem('crm_token');
      window.location.href = loginPath();
    }
    return Promise.reject(err);
  }
);

// Two components asking for the same URL at once share one request.
// The entry is dropped the moment it settles — no response outlives its request.
const inflight = new Map<string, ReturnType<typeof api.get>>();
const get = api.get.bind(api);
api.get = ((url: string, config?: Parameters<typeof get>[1]) => {
  if (config?.signal || config?.responseType) return get(url, config);
  const key = `${url}?${JSON.stringify(config?.params ?? null)}`;
  const pending = inflight.get(key);
  if (pending) return pending;
  const req = get(url, config).finally(() => inflight.delete(key));
  inflight.set(key, req);
  return req;
}) as typeof api.get;

export default api;
