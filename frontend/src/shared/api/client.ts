import { crossContextCoordinator, type CrossContextCoordinator } from '../browser/crossContextLock';
import { getApiRuntime } from '../runtime/runtime';
import {
  AUTHENTICATED_USER_ID_STORAGE_KEY,
  LEGACY_AUTH_CANARY_KEY,
  LEGACY_AUTH_GUARD_KEY,
  LEGACY_AUTH_REAUTH_KEY,
} from '../auth/legacySessionKeys';

const ACCESS_TOKEN_KEY = 'fit_access_token';
const AUTH_CHANNEL_NAME = 'fit_auth_session';
const AUTH_STORAGE_EVENT_KEY = 'fit_auth_session_event_v1';
const AUTH_GENERATION_KEY = 'fit_auth_session_generation_v1';
const AUTH_DISCARD_GENERATION_KEY = 'fit_auth_discard_generation_v1';
const AUTH_VERIFIED_LOGIN_KEY = 'fit_auth_verified_login_v1';
const AUTH_REFRESH_LOCK_NAME = 'fit-auth-refresh';
export const AUTH_LOGOUT_EVENT = 'fit:auth-logout';
export const AUTH_SESSION_EXPIRED_EVENT = 'fit:auth-session-expired';
export const AUTH_ACCOUNT_SWITCH_EVENT = 'fit:auth-account-switch';
export const AUTH_TOKEN_RECEIVED_EVENT = 'fit:auth-token-received';
export const AUTH_VERIFIED_LOGIN_EVENT = 'fit:auth-verified-login';
export const AUTH_UNVERIFIED_TOKEN_EVENT = 'fit:auth-unverified-token';

type AuthChannelMessage =
  | {
      type: 'access-token';
      token: string;
      userId?: number;
      loginId?: string;
      source?: 'refresh';
      refreshUserId?: number;
    }
  | { type: 'logout'; cause?: 'explicit-logout' }
  | { type: 'session-expired' }
  | { type: 'account-switch'; userId: number };
type AuthChange = AuthChannelMessage['type'] | 'verified-login' | 'legacy-logout';

let authRevision = 0;
let authBoundaryRevision = 0;
let authDiscardRevision = 0;
let authLoginRevision = 0;
let legacyReauthRequired = false;
let unverifiedTokenPending = false;
const pendingVerifiedLogins = new Map<
  string,
  Extract<AuthChannelMessage, { type: 'access-token' }>
>();

export function authIdentityPending(): boolean {
  return unverifiedTokenPending;
}

export function authBoundarySnapshot(): number {
  return authBoundaryRevision;
}

export function acceptLegacyAccessToken(token: string): boolean {
  if (!unverifiedTokenPending || requiresLegacyReauthentication()) return false;
  sessionStorage.setItem(ACCESS_TOKEN_KEY, token);
  unverifiedTokenPending = false;
  recordAuthChange('verified-login');
  return true;
}

export function requiresLegacyReauthentication(): boolean {
  try {
    return (
      legacyReauthRequired ||
      localStorage.getItem(LEGACY_AUTH_REAUTH_KEY) !== null ||
      (localStorage.getItem(LEGACY_AUTH_GUARD_KEY) === '1' &&
        localStorage.getItem(LEGACY_AUTH_CANARY_KEY) !== '1')
    );
  } catch {
    return legacyReauthRequired;
  }
}

export function establishLegacyAuthGuard(force = false): void {
  try {
    if (force || !localStorage.getItem(LEGACY_AUTH_GUARD_KEY)) {
      localStorage.setItem(LEGACY_AUTH_CANARY_KEY, '1');
      localStorage.setItem(LEGACY_AUTH_GUARD_KEY, '1');
    }
  } catch {
    // Browser storage may be unavailable.
  }
}

function setLegacyReauthentication(required: boolean): void {
  legacyReauthRequired = false;
  try {
    if (required && localStorage.getItem(LEGACY_AUTH_REAUTH_KEY) === null) {
      let previousId = '';
      try {
        const previous = JSON.parse(localStorage.getItem(AUTH_VERIFIED_LOGIN_KEY) ?? 'null') as {
          id?: unknown;
        } | null;
        if (typeof previous?.id === 'string') previousId = previous.id;
      } catch {
        // An unreadable marker cannot establish a previous login.
      }
      localStorage.setItem(LEGACY_AUTH_REAUTH_KEY, `blocked:${previousId}`);
    } else if (!required) localStorage.removeItem(LEGACY_AUTH_REAUTH_KEY);
  } catch {
    legacyReauthRequired = required;
    // The in-memory marker still protects the current tab.
  }
}

function recordAuthChange(type: AuthChange): void {
  authRevision += 1;
  if (type !== 'session-expired') authBoundaryRevision += 1;
  if (type === 'logout' || type === 'account-switch') authDiscardRevision += 1;
  if (type === 'verified-login') authLoginRevision += 1;
}

const authChannel =
  typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function'
    ? new window.BroadcastChannel(AUTH_CHANNEL_NAME)
    : null;

function receiveAuthMessage(message: AuthChannelMessage): void {
  if (message.type === 'access-token' && typeof message.token === 'string') {
    if (message.userId !== undefined && message.loginId !== undefined) {
      if (!Number.isSafeInteger(message.userId) || message.userId <= 0) return;
      if (typeof message.loginId !== 'string' || !message.loginId) return;
      try {
        const verified = JSON.parse(localStorage.getItem(AUTH_VERIFIED_LOGIN_KEY) ?? 'null') as {
          id?: unknown;
          userId?: unknown;
        } | null;
        if (verified?.id !== message.loginId || verified.userId !== message.userId) {
          pendingVerifiedLogins.set(message.loginId, message);
          if (pendingVerifiedLogins.size > 8)
            pendingVerifiedLogins.delete(pendingVerifiedLogins.keys().next().value!);
          return;
        }
        if (requiresLegacyReauthentication()) {
          const blocked = localStorage.getItem(LEGACY_AUTH_REAUTH_KEY);
          if (blocked === null) {
            setLegacyReauthentication(true);
            return;
          }
          if (blocked === `blocked:${verified.id}`) return;
        }
      } catch {
        return;
      }
      pendingVerifiedLogins.clear();
      setLegacyReauthentication(false);
      establishLegacyAuthGuard(true);
      unverifiedTokenPending = false;
      recordAuthChange('verified-login');
      window.dispatchEvent(new CustomEvent(AUTH_VERIFIED_LOGIN_EVENT, { detail: message.userId }));
    } else {
      if (requiresLegacyReauthentication() || unverifiedTokenPending) return;
      recordAuthChange(message.type);
      const localId = Number(sessionStorage.getItem(AUTHENTICATED_USER_ID_STORAGE_KEY));
      if (
        message.userId !== undefined ||
        message.source !== 'refresh' ||
        !Number.isSafeInteger(message.refreshUserId) ||
        message.refreshUserId !== localId ||
        localId <= 0
      ) {
        unverifiedTokenPending = true;
        sessionStorage.removeItem(ACCESS_TOKEN_KEY);
        window.dispatchEvent(
          new CustomEvent(AUTH_UNVERIFIED_TOKEN_EVENT, { detail: message.token }),
        );
        return;
      }
    }
    sessionStorage.setItem(ACCESS_TOKEN_KEY, message.token);
    window.dispatchEvent(new Event(AUTH_TOKEN_RECEIVED_EVENT));
  } else if (message.type === 'logout' || message.type === 'session-expired') {
    pendingVerifiedLogins.clear();
    const explicit = message.type === 'logout' && message.cause === 'explicit-logout';
    if (message.type === 'logout') setLegacyReauthentication(true);
    recordAuthChange(message.type === 'logout' && !explicit ? 'legacy-logout' : message.type);
    sessionStorage.removeItem(ACCESS_TOKEN_KEY);
    window.dispatchEvent(new Event(explicit ? AUTH_LOGOUT_EVENT : AUTH_SESSION_EXPIRED_EVENT));
  } else if (
    message.type === 'account-switch' &&
    Number.isSafeInteger(message.userId) &&
    message.userId > 0
  ) {
    pendingVerifiedLogins.clear();
    recordAuthChange(message.type);
    sessionStorage.removeItem(ACCESS_TOKEN_KEY);
    window.dispatchEvent(new CustomEvent(AUTH_ACCOUNT_SWITCH_EVENT, { detail: message.userId }));
  }
}

authChannel?.addEventListener('message', (event: MessageEvent<AuthChannelMessage>) => {
  if (!event.data || typeof event.data !== 'object' || !('type' in event.data)) return;
  receiveAuthMessage(event.data);
});

window.addEventListener('storage', (event) => {
  if (event.key === AUTH_VERIFIED_LOGIN_KEY && event.newValue) {
    try {
      const marker = JSON.parse(event.newValue) as { id?: unknown };
      if (typeof marker.id === 'string') {
        const pending = pendingVerifiedLogins.get(marker.id);
        if (pending) receiveAuthMessage(pending);
      }
    } catch {
      // Ignore malformed markers.
    }
    return;
  }
  if (
    event.key === LEGACY_AUTH_CANARY_KEY &&
    event.newValue === null &&
    requiresLegacyReauthentication()
  ) {
    setLegacyReauthentication(true);
    recordAuthChange('legacy-logout');
    sessionStorage.removeItem(ACCESS_TOKEN_KEY);
    window.dispatchEvent(new Event(AUTH_SESSION_EXPIRED_EVENT));
    return;
  }
  if (event.key !== AUTH_STORAGE_EVENT_KEY || authChannel || !event.newValue) return;
  try {
    const envelope = JSON.parse(event.newValue) as { message?: AuthChannelMessage };
    if (
      envelope.message?.type === 'logout' ||
      envelope.message?.type === 'session-expired' ||
      envelope.message?.type === 'account-switch' ||
      envelope.message?.type === 'access-token'
    ) {
      receiveAuthMessage(envelope.message);
    }
  } catch {
    // Ignore malformed cross-tab messages.
  }
});

function broadcastAuthMessage(message: AuthChannelMessage): void {
  if (authChannel) {
    authChannel.postMessage(message);
    return;
  }
  try {
    const id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random()}`;
    localStorage.setItem(AUTH_STORAGE_EVENT_KEY, JSON.stringify({ id, message }));
    localStorage.removeItem(AUTH_STORAGE_EVENT_KEY);
  } catch {
    // Session state remains usable in the current restrictive WebView.
  }
}

function authGeneration(): string | null {
  try {
    return localStorage.getItem(AUTH_GENERATION_KEY);
  } catch {
    return null;
  }
}

function advanceAuthGeneration(type: AuthChange, userId?: number): string | undefined {
  recordAuthChange(type);
  try {
    const id =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now()}-${Math.random()}`;
    localStorage.setItem(AUTH_GENERATION_KEY, id);
    if (type === 'logout' || type === 'account-switch') {
      localStorage.setItem(AUTH_DISCARD_GENERATION_KEY, id);
      localStorage.removeItem(AUTH_VERIFIED_LOGIN_KEY);
    }
    if (type === 'verified-login')
      localStorage.setItem(AUTH_VERIFIED_LOGIN_KEY, JSON.stringify({ id, userId }));
    return id;
  } catch {
    // BroadcastChannel remains the primary transport when shared storage is unavailable.
  }
}

async function waitForWinnerToken(tokenBeforeLock: string | null): Promise<boolean> {
  if (getAccessToken() !== tokenBeforeLock) return Boolean(getAccessToken());
  return new Promise((resolve) => {
    const finish = () => {
      window.clearTimeout(timeout);
      window.removeEventListener(AUTH_TOKEN_RECEIVED_EVENT, onToken);
      resolve(Boolean(getAccessToken() && getAccessToken() !== tokenBeforeLock));
    };
    const onToken = () => finish();
    const timeout = window.setTimeout(finish, 250);
    window.addEventListener(AUTH_TOKEN_RECEIVED_EVENT, onToken, { once: true });
  });
}

export class ApiError extends Error {
  status: number;
  body: unknown;

  constructor(message: string, status: number, body: unknown = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.body = body;
  }
}

const DEFAULT_USER_FACING_ERROR = 'Не удалось выполнить запрос. Попробуйте ещё раз.';
const SERVER_ERROR_MESSAGE = 'Сервис временно недоступен. Попробуйте ещё раз.';
const STATUS_ERROR_MESSAGES: Record<number, string> = {
  400: 'Не удалось выполнить запрос. Проверьте введённые данные.',
  401: 'Сессия недействительна или истекла. Войдите снова.',
  403: 'Недостаточно прав для выполнения этого действия.',
  404: 'Запрошенные данные не найдены.',
  409: 'Данные уже изменились. Обновите страницу и повторите попытку.',
  422: 'Проверьте введённые данные.',
  429: 'Слишком много запросов. Попробуйте позже.',
};
const UNSAFE_DETAIL_PATTERN =
  /<[^>]*>|traceback|stack trace|exception|\berror\b|\b(?:select|insert|update|delete|drop|alter|create)\b|\bsql\b|postgres|psycopg|sqlalchemy|connection\s*string|\b(?:access\s+|refresh\s+)?token\b|bearer\s+|secret|password|authorization|https?:\/\/|file:\/\/|(?:[A-Za-z]:[\\/])|(?:^|[\s(["'])\/(?:app|usr|var|home|tmp|workspace|etc)(?:[\\/]|$)/i;

function hasControlCharacters(value: string): boolean {
  return Array.from(value).some((character) => {
    const code = character.charCodeAt(0);
    return code < 32 || code === 127;
  });
}

function isSafeUserFacingDetail(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const detail = value.trim();
  if (
    !detail ||
    detail.length > 500 ||
    !/[А-Яа-яЁё]/u.test(detail) ||
    hasControlCharacters(detail) ||
    UNSAFE_DETAIL_PATTERN.test(detail) ||
    /[A-Za-z0-9_-]{24,}/.test(detail)
  ) {
    return false;
  }
  return true;
}

function errorDetail(body: unknown): unknown {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  if (!Object.prototype.hasOwnProperty.call(body, 'detail')) return null;
  const detail = (body as { detail?: unknown }).detail;
  if (typeof detail === 'string') return detail;
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return null;
  if (!Object.prototype.hasOwnProperty.call(detail, 'message')) return null;
  return (detail as { message?: unknown }).message;
}

export function apiErrorDetailIncludes(error: unknown, phrase: string): boolean {
  if (!(error instanceof ApiError)) return false;
  const normalizedPhrase = phrase.trim().toLowerCase();
  const detail = errorDetail(error.body);
  return Boolean(
    normalizedPhrase &&
    typeof detail === 'string' &&
    detail.toLowerCase().includes(normalizedPhrase),
  );
}

function statusErrorMessage(status: number): string {
  if (status >= 500 && status <= 599) return SERVER_ERROR_MESSAGE;
  return STATUS_ERROR_MESSAGES[status] ?? DEFAULT_USER_FACING_ERROR;
}

function userFacingResponseErrorMessage(status: number, body: unknown): string {
  if (status >= 500 && status <= 599) return SERVER_ERROR_MESSAGE;
  const detail = errorDetail(body);
  return isSafeUserFacingDetail(detail) ? detail.trim() : statusErrorMessage(status);
}

export function getUserFacingErrorMessage(
  error: unknown,
  fallback = DEFAULT_USER_FACING_ERROR,
): string {
  if (!(error instanceof ApiError)) return fallback;
  if (error.status >= 500 && error.status <= 599) return SERVER_ERROR_MESSAGE;
  if (error.status === 0 || error.body === null) {
    return isSafeUserFacingDetail(error.message) ? error.message.trim() : fallback;
  }
  return userFacingResponseErrorMessage(error.status, error.body);
}

function migrateLegacyToken(): void {
  const legacy = localStorage.getItem(ACCESS_TOKEN_KEY);
  if (legacy && !sessionStorage.getItem(ACCESS_TOKEN_KEY)) {
    sessionStorage.setItem(ACCESS_TOKEN_KEY, legacy);
  }
  localStorage.removeItem(ACCESS_TOKEN_KEY);
  localStorage.removeItem('fit_refresh_token');
  localStorage.removeItem(AUTH_STORAGE_EVENT_KEY);
}

migrateLegacyToken();

export function getAccessToken(): string | null {
  return unverifiedTokenPending || requiresLegacyReauthentication()
    ? null
    : sessionStorage.getItem(ACCESS_TOKEN_KEY);
}

export function setAccessToken(token: string, verifiedUserId?: number): void {
  if (
    verifiedUserId !== undefined &&
    (!Number.isSafeInteger(verifiedUserId) || verifiedUserId <= 0)
  )
    throw new Error('Некорректный идентификатор аккаунта');
  const storedUserId = Number(sessionStorage.getItem(AUTHENTICATED_USER_ID_STORAGE_KEY));
  sessionStorage.setItem(ACCESS_TOKEN_KEY, token);
  const loginId = advanceAuthGeneration(
    verifiedUserId === undefined ? 'access-token' : 'verified-login',
    verifiedUserId,
  );
  const message: AuthChannelMessage =
    verifiedUserId === undefined
      ? {
          type: 'access-token',
          token,
          source: 'refresh',
          ...(Number.isSafeInteger(storedUserId) && storedUserId > 0
            ? { refreshUserId: storedUserId }
            : {}),
        }
      : { type: 'access-token', token, userId: verifiedUserId, ...(loginId ? { loginId } : {}) };
  if (verifiedUserId !== undefined) {
    establishLegacyAuthGuard(true);
    setLegacyReauthentication(false);
    unverifiedTokenPending = false;
  }
  broadcastAuthMessage(message);
}

export function clearAccessToken(): void {
  pendingVerifiedLogins.clear();
  setLegacyReauthentication(true);
  unverifiedTokenPending = false;
  try {
    localStorage.removeItem(LEGACY_AUTH_GUARD_KEY);
    localStorage.removeItem(LEGACY_AUTH_CANARY_KEY);
  } catch {
    // Storage may be unavailable.
  }
  sessionStorage.removeItem(ACCESS_TOKEN_KEY);
  advanceAuthGeneration('logout');
  window.dispatchEvent(new Event(AUTH_LOGOUT_EVENT));
  broadcastAuthMessage({ type: 'logout', cause: 'explicit-logout' });
}

export function discardBlockedAccessToken(): void {
  if (requiresLegacyReauthentication()) sessionStorage.removeItem(ACCESS_TOKEN_KEY);
}

export function expireAccessToken(): void {
  pendingVerifiedLogins.clear();
  sessionStorage.removeItem(ACCESS_TOKEN_KEY);
  advanceAuthGeneration('session-expired');
  window.dispatchEvent(new Event(AUTH_SESSION_EXPIRED_EVENT));
  broadcastAuthMessage({ type: 'session-expired' });
}

export function switchAuthenticatedAccount(userId: number): void {
  if (!Number.isSafeInteger(userId) || userId <= 0)
    throw new Error('Некорректный идентификатор аккаунта');
  pendingVerifiedLogins.clear();
  advanceAuthGeneration('account-switch');
  window.dispatchEvent(new CustomEvent(AUTH_ACCOUNT_SWITCH_EVENT, { detail: userId }));
  broadcastAuthMessage({ type: 'account-switch', userId });
}

export function invalidateLocalAccount(userId: number): void {
  recordAuthChange('account-switch');
  sessionStorage.removeItem(ACCESS_TOKEN_KEY);
  window.dispatchEvent(new CustomEvent(AUTH_ACCOUNT_SWITCH_EVENT, { detail: userId }));
}

function verifiedLoginGeneration(): string | null {
  try {
    return localStorage.getItem(AUTH_VERIFIED_LOGIN_KEY);
  } catch {
    return null;
  }
}

export function authDiscardSnapshot() {
  let generation: string | null = null;
  try {
    generation = localStorage.getItem(AUTH_DISCARD_GENERATION_KEY);
  } catch {
    // The in-memory revision still protects this tab when storage is unavailable.
  }
  return { generation, revision: authDiscardRevision, verifiedLogin: verifiedLoginGeneration() };
}

export function authDiscardChanged(
  snapshot: ReturnType<typeof authDiscardSnapshot> & { userId?: number },
): boolean {
  const current = authDiscardSnapshot();
  if (snapshot.generation !== current.generation || snapshot.revision !== current.revision)
    return true;
  if (snapshot.userId && snapshot.verifiedLogin !== current.verifiedLogin) {
    try {
      return JSON.parse(current.verifiedLogin ?? 'null')?.userId !== snapshot.userId;
    } catch {
      return true;
    }
  }
  return false;
}

async function responseError(response: Response): Promise<ApiError> {
  const text = await response.text();
  let body: unknown = text;
  try {
    body = JSON.parse(text);
  } catch {
    // Keep the raw body for diagnostics, but do not show non-JSON responses to users.
  }
  return new ApiError(userFacingResponseErrorMessage(response.status, body), response.status, body);
}

let refreshPromise: Promise<boolean> | null = null;

async function requestAccessTokenRefresh(tokenBeforeRequest: string | null): Promise<boolean> {
  const session = authSessionSnapshot();
  const discard = authDiscardSnapshot();
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 15_000);
  try {
    const response = await fetch('/api/v1/auth/refresh', {
      method: 'POST',
      credentials: 'same-origin',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (authDiscardChanged(discard)) return false;
    if (authSessionChanged(session)) {
      const winnerToken = getAccessToken();
      return Boolean(winnerToken && winnerToken !== tokenBeforeRequest);
    }
    if (!response.ok) {
      const winnerToken = getAccessToken();
      if (winnerToken && winnerToken !== tokenBeforeRequest) return true;
      if (response.status === 401 || response.status === 403) expireAccessToken();
      return false;
    }
    const data = (await response.json()) as { access_token?: unknown };
    if (authDiscardChanged(discard)) return false;
    if (authSessionChanged(session)) {
      const winnerToken = getAccessToken();
      return Boolean(winnerToken && winnerToken !== tokenBeforeRequest);
    }
    if (typeof data.access_token !== 'string' || !data.access_token) {
      const winnerToken = getAccessToken();
      if (winnerToken && winnerToken !== tokenBeforeRequest) return true;
      expireAccessToken();
      return false;
    }
    setAccessToken(data.access_token);
    return true;
  } catch {
    if (authDiscardChanged(discard)) return false;
    const winnerToken = getAccessToken();
    return Boolean(winnerToken && winnerToken !== tokenBeforeRequest);
  } finally {
    window.clearTimeout(timeout);
  }
}

export async function coordinateAccessTokenRefresh(
  coordinator: CrossContextCoordinator = crossContextCoordinator,
): Promise<boolean> {
  if (unverifiedTokenPending || requiresLegacyReauthentication()) return false;
  const tokenBeforeLock = getAccessToken();
  const generationBeforeLock = authGeneration();
  const revisionBeforeLock = authRevision;
  const discard = authDiscardSnapshot();
  try {
    return await coordinator.run(AUTH_REFRESH_LOCK_NAME, async () => {
      if (unverifiedTokenPending || requiresLegacyReauthentication() || authDiscardChanged(discard))
        return false;
      const tokenAfterLock = getAccessToken();
      if (tokenAfterLock && tokenAfterLock !== tokenBeforeLock) return true;
      if (authGeneration() !== generationBeforeLock || authRevision !== revisionBeforeLock) {
        const winner = await waitForWinnerToken(tokenBeforeLock);
        return !authDiscardChanged(discard) && winner;
      }
      return requestAccessTokenRefresh(tokenAfterLock);
    });
  } catch {
    return false;
  }
}

export async function refreshAccessToken(): Promise<boolean> {
  if (refreshPromise) return refreshPromise;
  refreshPromise = (async () => {
    try {
      return await coordinateAccessTokenRefresh();
    } finally {
      refreshPromise = null;
    }
  })();
  return refreshPromise;
}

export interface ApiOptions extends Omit<RequestInit, 'body'> {
  body?: unknown;
  timeoutMs?: number;
  retryAuth?: boolean;
}

function authSessionSnapshot() {
  return {
    token: getAccessToken(),
    generation: authGeneration(),
    revision: authRevision,
    boundaryRevision: authBoundaryRevision,
    loginRevision: authLoginRevision,
    verifiedLogin: verifiedLoginGeneration(),
    userId: Number(sessionStorage.getItem(AUTHENTICATED_USER_ID_STORAGE_KEY)),
  };
}

function authLoginChanged(session: ReturnType<typeof authSessionSnapshot>): boolean {
  return (
    session.loginRevision !== authLoginRevision ||
    session.verifiedLogin !== verifiedLoginGeneration()
  );
}

function authSessionChanged(session: ReturnType<typeof authSessionSnapshot>): boolean {
  return (
    session.token !== getAccessToken() ||
    session.generation !== authGeneration() ||
    session.revision !== authRevision ||
    authLoginChanged(session)
  );
}

function assertCurrentAuthSession(session: ReturnType<typeof authSessionSnapshot>): void {
  if (authSessionChanged(session)) throw new DOMException('Сессия изменилась', 'AbortError');
}

function verifiedSameAccountLogin(
  session: ReturnType<typeof authSessionSnapshot>,
  discard: ReturnType<typeof authDiscardSnapshot>,
): boolean {
  try {
    const currentMarker = verifiedLoginGeneration();
    if (
      !Number.isSafeInteger(session.userId) ||
      session.userId <= 0 ||
      !session.token ||
      !getAccessToken() ||
      Number(sessionStorage.getItem(AUTHENTICATED_USER_ID_STORAGE_KEY)) !== session.userId ||
      !session.verifiedLogin ||
      !currentMarker ||
      currentMarker === session.verifiedLogin ||
      authDiscardChanged({ ...discard, userId: session.userId })
    )
      return false;
    const before = JSON.parse(session.verifiedLogin) as { id?: unknown; userId?: unknown };
    const after = JSON.parse(currentMarker) as { id?: unknown; userId?: unknown };
    return (
      typeof before.id === 'string' &&
      before.id.length > 0 &&
      before.userId === session.userId &&
      typeof after.id === 'string' &&
      after.id.length > 0 &&
      after.userId === session.userId
    );
  } catch {
    return false;
  }
}

function waitForCrossTabToken(
  session: ReturnType<typeof authSessionSnapshot>,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      window.removeEventListener(AUTH_TOKEN_RECEIVED_EVENT, finish);
      window.removeEventListener(AUTH_LOGOUT_EVENT, finish);
      window.removeEventListener(AUTH_SESSION_EXPIRED_EVENT, finish);
      window.removeEventListener(AUTH_ACCOUNT_SWITCH_EVENT, finish);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    window.addEventListener(AUTH_TOKEN_RECEIVED_EVENT, finish);
    window.addEventListener(AUTH_LOGOUT_EVENT, finish);
    window.addEventListener(AUTH_SESSION_EXPIRED_EVENT, finish);
    window.addEventListener(AUTH_ACCOUNT_SWITCH_EVENT, finish);
    signal.addEventListener('abort', finish);
    if (signal.aborted || authRevision !== session.revision) finish();
  });
}

export async function api<T>(path: string, options: ApiOptions = {}): Promise<T> {
  return apiAttempt<T>(path, options, false);
}

async function apiAttempt<T>(
  path: string,
  options: ApiOptions,
  retriedSameAccount: boolean,
): Promise<T> {
  const { body, timeoutMs = 15_000, retryAuth = true, headers, signal, ...init } = options;
  const startedAt = performance.now();
  const discard = authDiscardSnapshot();
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  const abortFromCaller = () => controller.abort(signal?.reason);
  if (signal?.aborted) abortFromCaller();
  else signal?.addEventListener('abort', abortFromCaller, { once: true });
  const session = authSessionSnapshot();
  const token = session.token;
  const formData = typeof FormData !== 'undefined' && body instanceof FormData;
  const runtime = getApiRuntime();
  try {
    if (runtime.kind === 'demo') {
      if (formData) {
        throw new ApiError('Загрузка файлов недоступна в демо-режиме.', 403);
      }
      const method = (init.method ?? 'GET').toUpperCase();
      const response = await fetch('/api/v1/demo/sessions/current/transport', {
        method: 'POST',
        credentials: 'omit',
        signal: controller.signal,
        headers: {
          'Content-Type': 'application/json',
          'X-Demo-Session': runtime.sessionToken,
        },
        body: JSON.stringify({
          path,
          method,
          body: body === undefined ? null : typeof body === 'string' ? body : body,
        }),
      });
      if (!response.ok) throw await responseError(response);
      if (response.status === 204) return undefined as T;
      const text = await response.text();
      if (method !== 'GET' && method !== 'HEAD') void runtime.onMutation?.();
      return (text ? JSON.parse(text) : null) as T;
    }
    const response = await fetch(path, {
      ...init,
      credentials: 'same-origin',
      signal: controller.signal,
      headers: {
        ...(body !== undefined && !formData ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      ...(body !== undefined
        ? {
            body: formData ? body : typeof body === 'string' ? body : JSON.stringify(body),
          }
        : {}),
    });
    assertCurrentAuthSession(session);
    if (response.status === 401 && retryAuth) {
      const refreshed = await refreshAccessToken();
      if (authDiscardChanged(discard) || authLoginChanged(session))
        throw new DOMException('Сессия изменилась', 'AbortError');
      if (refreshed)
        return apiAttempt<T>(path, { ...options, retryAuth: false }, retriedSameAccount);
      if (session.boundaryRevision !== authBoundaryRevision)
        throw new DOMException('Сессия изменилась', 'AbortError');
    }
    if (!response.ok) {
      const error = await responseError(response);
      if (response.status !== 401 || !retryAuth) assertCurrentAuthSession(session);
      else if (session.boundaryRevision !== authBoundaryRevision)
        throw new DOMException('Сессия изменилась', 'AbortError');
      throw error;
    }
    if (response.status === 204) return undefined as T;
    const text = await response.text();
    assertCurrentAuthSession(session);
    return (text ? JSON.parse(text) : null) as T;
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      if (
        !retriedSameAccount &&
        runtime.kind !== 'demo' &&
        (init.method ?? 'GET').toUpperCase() === 'GET' &&
        body === undefined &&
        headers === undefined &&
        retryAuth &&
        !controller.signal.aborted &&
        !signal?.aborted &&
        authSessionChanged(session) &&
        verifiedSameAccountLogin(session, discard)
      ) {
        // Shared storage can announce a verified login before its token arrives.
        if (authRevision === session.revision)
          await waitForCrossTabToken(session, controller.signal);
        const remaining = timeoutMs - (performance.now() - startedAt);
        if (
          !controller.signal.aborted &&
          !signal?.aborted &&
          remaining > 0 &&
          authRevision === session.revision + 1 &&
          verifiedSameAccountLogin(session, discard)
        ) {
          return apiAttempt<T>(path, { ...options, timeoutMs: remaining }, true);
        }
      }
      if (signal?.aborted || authSessionChanged(session)) throw error;
      throw new ApiError('Сервер не ответил вовремя. Попробуйте снова.', 0);
    }
    if (error instanceof TypeError) {
      throw new ApiError('Нет соединения с сервером. Проверьте интернет и попробуйте снова.', 0);
    }
    throw error;
  } finally {
    window.clearTimeout(timer);
    signal?.removeEventListener('abort', abortFromCaller);
  }
}

export interface ApiFile {
  blob: Blob;
  filename: string | null;
}

function responseFilename(response: Response): string | null {
  const disposition = response.headers.get('Content-Disposition');
  const match = disposition?.match(/filename="([^"\\/]+)"/i);
  return match?.[1] ?? null;
}

export async function apiFile(
  path: string,
  { retryAuth = true }: { retryAuth?: boolean } = {},
): Promise<ApiFile> {
  const discard = authDiscardSnapshot();
  if (getApiRuntime().kind === 'demo') {
    throw new ApiError('Скачивание файлов недоступно в демо-режиме.', 403);
  }
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 15_000);
  const session = authSessionSnapshot();
  const token = session.token;
  try {
    const response = await fetch(path, {
      credentials: 'same-origin',
      signal: controller.signal,
      headers: token ? { Authorization: `Bearer ${token}` } : undefined,
    });
    assertCurrentAuthSession(session);
    if (response.status === 401 && retryAuth) {
      const refreshed = await refreshAccessToken();
      if (authDiscardChanged(discard) || authLoginChanged(session))
        throw new DOMException('Сессия изменилась', 'AbortError');
      if (refreshed) return apiFile(path, { retryAuth: false });
      if (session.boundaryRevision !== authBoundaryRevision)
        throw new DOMException('Сессия изменилась', 'AbortError');
    }
    if (!response.ok) {
      const error = await responseError(response);
      if (response.status !== 401 || !retryAuth) assertCurrentAuthSession(session);
      else if (session.boundaryRevision !== authBoundaryRevision)
        throw new DOMException('Сессия изменилась', 'AbortError');
      throw error;
    }
    const blob = await response.blob();
    assertCurrentAuthSession(session);
    return { blob, filename: responseFilename(response) };
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      if (authSessionChanged(session)) throw error;
      throw new ApiError('Сервер не ответил вовремя. Попробуйте снова.', 0);
    }
    if (error instanceof TypeError) {
      throw new ApiError('Нет соединения с сервером. Проверьте интернет и попробуйте снова.', 0);
    }
    throw error;
  } finally {
    window.clearTimeout(timer);
  }
}
