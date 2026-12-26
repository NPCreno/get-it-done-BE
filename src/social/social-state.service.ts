import { createHash } from 'crypto';
import { Injectable } from '@nestjs/common';
import { API_CONTRACT } from 'src/common/api-contract';
import { randomToken, SocialProvider } from './social-providers';

/** login: sign in; link: connect in Settings; delete: prove the account to delete it. */
export type SocialMode = 'login' | 'link' | 'delete';

export interface SocialStateEntry {
  provider: SocialProvider;
  mode: SocialMode;
  /** link and delete modes: the account that started it. */
  userId: string | null;
  rememberMe: boolean;
  /** ANL-01, login mode: the signup's campaign tag, or null. */
  ref?: string | null;
  campaign?: string | null;
  /** PKCE verifier (Google); kept here, never sent to the browser. */
  verifier: string;
  expiresAt: number;
}

const TTL_MS = API_CONTRACT.social.stateMinutes * 60_000;
const MAX_ENTRIES = 5_000;

const keyOf = (state: string) =>
  createHash('sha256').update(state).digest('hex');

/**
 * FEAT-04a: pending sign-ins, in memory (one API instance, like the rate
 * limits and chat rooms). Keyed by the SHA-256 of the state. A state works
 * once: any lookup removes it. Expired entries are pruned on each write;
 * past MAX_ENTRIES the oldest go first. A restart forgets them, so a
 * sign-in open during a deploy has to start again.
 */
@Injectable()
export class SocialStateService {
  private readonly entries = new Map<string, SocialStateEntry>();

  /** Overridable clock for tests. */
  now(): number {
    return Date.now();
  }

  create(e: Omit<SocialStateEntry, 'verifier' | 'expiresAt'>): {
    state: string;
    verifier: string;
  } {
    this.prune();
    const state = randomToken();
    const verifier = randomToken();
    this.entries.set(keyOf(state), {
      ...e,
      verifier,
      expiresAt: this.now() + TTL_MS,
    });
    return { state, verifier };
  }

  /** The entry if the state is live and for this provider and mode; always used up. */
  consume(
    state: string,
    provider: SocialProvider,
    mode: SocialMode,
  ): SocialStateEntry | null {
    const k = keyOf(state);
    const e = this.entries.get(k);
    if (!e) return null;
    this.entries.delete(k);
    if (e.expiresAt <= this.now()) return null;
    if (e.provider !== provider || e.mode !== mode) return null;
    return e;
  }

  size(): number {
    return this.entries.size;
  }

  private prune(): void {
    const now = this.now();
    for (const [k, e] of this.entries)
      if (e.expiresAt <= now) this.entries.delete(k);
    while (this.entries.size >= MAX_ENTRIES) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) break;
      this.entries.delete(oldest);
    }
  }
}
