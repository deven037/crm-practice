import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { User } from '../types';
import { apiFetch, clearToken, getToken, setToken } from '../data/apiFetch';
import { initStore } from '../data/store';
import { PublicBank, rememberBank } from '../data/frontDoor';
import { applyBankTheme } from '../theme/bankTheme';
import { endsSession, isAsleep, NOT_ANSWERING, whenAwake } from '../data/whenAwake';

/** Which bank to sign in to, when the email alone does not settle it. */
export interface BankChoice {
  bankId?: string;
  bankName?: string;
}

/** A failed sign-in: the message to show, the server's code, and the banks to choose from when it asks. */
export interface LoginFailure {
  message: string;
  code: string;
  banks?: PublicBank[];
}

interface Session {
  token: string;
  user: User;
  bank?: PublicBank;
  mustChangePassword?: boolean;
}

interface AuthState {
  user: User | null | undefined; // undefined = still checking the stored session
  /** Signs in. Resolves to null on success, or to what went wrong. */
  login: (email: string, password: string, remember: boolean, bank?: BankChoice, onWaking?: () => void) => Promise<LoginFailure | null>;
  /** Starts a session the server has just issued (an accepted invite, a changed password). */
  startSession: (session: Session, remember: boolean) => Promise<void>;
  logout: () => void;
  refreshUser: () => Promise<void>;
  /** While `user` is undefined: is the server slow to wake, or did it never answer? */
  waiting: 'no' | 'waking' | 'failed';
  /** Checks the stored session again after `waiting` became 'failed'. */
  retrySession: () => void;
}

const AuthContext = createContext<AuthState>({
  user: undefined,
  login: async () => ({ message: 'Auth not ready', code: 'not_ready' }),
  startSession: async () => {},
  logout: () => {},
  refreshUser: async () => {},
  waiting: 'no',
  retrySession: () => {},
});

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null | undefined>(undefined);
  const [waiting, setWaiting] = useState<AuthState['waiting']>('no');
  const [attempt, setAttempt] = useState(0);

  const loadUser = useCallback(async (ask: () => Promise<User>, stale: () => boolean = () => false) => {
    if (!getToken()) {
      setUser(null);
      return;
    }
    try {
      const me = await ask();
      // Warm the data cache only once a valid session is confirmed — /api/bootstrap
      // requires auth, so this can't run before we know the stored token is good.
      // A failed warm-up must not end the session: the shell shows its own error and Retry.
      // Only a 401 does (apiFetch clears the token), so the token tells the two apart.
      // Someone who must replace their password first has no data to load yet.
      if (!me.mustChangePassword) await initStore().catch(() => undefined);
      if (!stale()) setUser(getToken() ? me : null);
    } catch (error) {
      if (stale()) return;
      // Only the server's own refusal signs someone out. No answer says nothing about the session.
      if (!getToken() || endsSession(error)) setUser(null);
      else setWaiting('failed');
    }
  }, []);

  // Opening the app: keep asking while the server wakes up.
  useEffect(() => {
    let left = false;
    setWaiting('no');
    void loadUser(
      () => whenAwake(() => apiFetch<User>('/auth/me'), {
        retry: (error) => Boolean(getToken()) && !endsSession(error),
        onWaking: () => setWaiting('waking'),
        cancelled: () => left,
      }),
      () => left
    );
    return () => { left = true; };
  }, [loadUser, attempt]);

  /** After a change to the signed-in person. One try: if it fails, what is on screen stays. */
  const refreshUser = useCallback(() => loadUser(() => apiFetch<User>('/auth/me')), [loadUser]);
  const retrySession = useCallback(() => setAttempt((n) => n + 1), []);

  const startSession = useCallback(async (session: Session, remember: boolean) => {
    setToken(session.token, remember);
    if (session.bank) {
      // The device remembers the bank: its branded sign-in opens directly next time.
      rememberBank(session.bank);
      applyBankTheme(session.bank.color);
    }
    const mustChangePassword = Boolean(session.mustChangePassword ?? session.user.mustChangePassword);
    if (!mustChangePassword) await initStore();
    setUser({ ...session.user, mustChangePassword });
  }, []);

  const login = useCallback(
    async (email: string, password: string, remember: boolean, bank: BankChoice = {}, onWaking?: () => void) => {
      try {
        const session = await whenAwake(() => apiFetch<Session>('/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password, remember, ...bank }),
        }), { onWaking });
        await startSession(session, remember);
        return null;
      } catch (e) {
        if (isAsleep(e)) return { message: NOT_ANSWERING, code: 'not_answering' };
        const error = e as Error & { code?: string; details?: { banks?: PublicBank[] } };
        return { message: error.message, code: error.code ?? 'request_failed', banks: error.details?.banks };
      }
    },
    [startSession]
  );

  const logout = useCallback(() => {
    clearToken();
    setUser(null);
  }, []);

  return <AuthContext.Provider value={{ user, login, startSession, logout, refreshUser, waiting, retrySession }}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
