import crypto from 'node:crypto';
import http from 'node:http';
import { type DesktopVault } from '../security/vault';

const OAUTH_CLIENT_VAULT_KEY = 'gcal_oauth_client_v1';
const OAUTH_TOKENS_VAULT_KEY = 'gcal_oauth_tokens_v1';
const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';

/**
 * Least-privilege Google Calendar scope: grants access ONLY to the secondary
 * calendar created by Focus Budget ("Focus Budget · Vencimientos"), never to
 * the user's personal or work calendars.
 */
export const GOOGLE_CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.app.created';

export interface GoogleOAuthClientConfig {
  clientId: string;
  clientSecret?: string;
}

export interface GoogleOAuthTokens {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // Epoch ms
  scope: string;
}

function base64Url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export class GoogleOAuthManager {
  private readonly vault: DesktopVault;
  private readonly fetchImpl: typeof fetch;

  constructor(vault: DesktopVault, fetchImpl: typeof fetch = fetch) {
    this.vault = vault;
    this.fetchImpl = fetchImpl;
  }

  saveClientConfig(config: GoogleOAuthClientConfig): void {
    const clientId = config.clientId.trim();
    if (!clientId || !clientId.endsWith('.apps.googleusercontent.com')) {
      throw new Error(
        'El Client ID debe ser un identificador válido de Google (*.apps.googleusercontent.com).'
      );
    }
    const sanitized: GoogleOAuthClientConfig = {
      clientId,
      clientSecret: config.clientSecret?.trim() || undefined,
    };
    this.vault.setSecret(OAUTH_CLIENT_VAULT_KEY, JSON.stringify(sanitized));
  }

  getClientConfig(): GoogleOAuthClientConfig | null {
    const raw = this.vault.getSecret(OAUTH_CLIENT_VAULT_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as GoogleOAuthClientConfig;
    } catch {
      return null;
    }
  }

  getStoredTokens(): GoogleOAuthTokens | null {
    const raw = this.vault.getSecret(OAUTH_TOKENS_VAULT_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as GoogleOAuthTokens;
    } catch {
      return null;
    }
  }

  isConfigured(): boolean {
    return Boolean(this.getClientConfig()?.clientId);
  }

  isConnected(): boolean {
    return Boolean(this.getStoredTokens()?.refreshToken);
  }

  disconnect(): void {
    this.vault.deleteSecret(OAUTH_TOKENS_VAULT_KEY);
  }

  /**
   * Executes RFC 8252 OAuth 2.0 PKCE loopback authorization flow strictly on 127.0.0.1:<ephemeral>.
   */
  async authorizeInteractive(openExternalUrl: (url: string) => Promise<void>): Promise<GoogleOAuthTokens> {
    const client = this.getClientConfig();
    if (!client?.clientId) {
      throw new Error('Primero configurá tu Google OAuth Client ID de escritorio.');
    }

    const codeVerifier = base64Url(crypto.randomBytes(64));
    const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());
    const expectedState = base64Url(crypto.randomBytes(24));

    const { code, redirectUri } = await new Promise<{ code: string; redirectUri: string }>(
      (resolve, reject) => {
        let settled = false;
        const finish = (fn: () => void) => {
          if (settled) return;
          settled = true;
          clearTimeout(timeout);
          server.close();
          fn();
        };

        const server = http.createServer((req, res) => {
          const reqUrl = new URL(req.url || '/', 'http://127.0.0.1');
          if (reqUrl.pathname !== '/oauth2callback') {
            res.writeHead(404);
            res.end('Not found');
            return;
          }

          const state = reqUrl.searchParams.get('state') || '';
          const codeParam = reqUrl.searchParams.get('code') || '';
          const errorParam = reqUrl.searchParams.get('error');

          const stateBufA = Buffer.from(state, 'utf8');
          const stateBufB = Buffer.from(expectedState, 'utf8');
          const stateValid =
            stateBufA.length === stateBufB.length && crypto.timingSafeEqual(stateBufA, stateBufB);

          if (errorParam || !stateValid || !codeParam) {
            res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(
              '<html><body style="font-family:sans-serif;background:#0A0D12;color:#F8FAFC;padding:32px"><h2>Autorización cancelada o inválida</h2><p>Podés cerrar esta pestaña y volver a Focus Budget.</p></body></html>'
            );
            finish(() =>
              reject(
                new Error(
                  errorParam
                    ? `Google rechazó la autorización (${errorParam}).`
                    : 'Parámetro state OAuth inválido.'
                )
              )
            );
            return;
          }

          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            '<html><body style="font-family:sans-serif;background:#0A0D12;color:#F8FAFC;padding:32px"><h2>¡Google Calendar conectado!</h2><p>Ya podés cerrar esta pestaña y volver a Focus Budget Desktop.</p></body></html>'
          );

          const addr = server.address();
          const port = addr && typeof addr === 'object' ? addr.port : 0;
          finish(() =>
            resolve({
              code: codeParam,
              redirectUri: `http://127.0.0.1:${port}/oauth2callback`,
            })
          );
        });

        const timeout = setTimeout(() => {
          finish(() => reject(new Error('Tiempo agotado esperando la autorización de Google (180s).')));
        }, 180_000);

        server.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          if (!addr || typeof addr !== 'object') {
            finish(() => reject(new Error('No se pudo abrir el puerto local OAuth2.')));
            return;
          }
          const redirectUri = `http://127.0.0.1:${addr.port}/oauth2callback`;
          const authUrl = new URL(GOOGLE_AUTH_ENDPOINT);
          authUrl.searchParams.set('client_id', client.clientId);
          authUrl.searchParams.set('redirect_uri', redirectUri);
          authUrl.searchParams.set('response_type', 'code');
          authUrl.searchParams.set('scope', GOOGLE_CALENDAR_SCOPE);
          authUrl.searchParams.set('code_challenge', codeChallenge);
          authUrl.searchParams.set('code_challenge_method', 'S256');
          authUrl.searchParams.set('state', expectedState);
          authUrl.searchParams.set('access_type', 'offline');
          authUrl.searchParams.set('prompt', 'consent');

          void openExternalUrl(authUrl.toString()).catch((err) => {
            finish(() => reject(err));
          });
        });
      }
    );

    const form = new URLSearchParams({
      client_id: client.clientId,
      code,
      code_verifier: codeVerifier,
      grant_type: 'authorization_code',
      redirect_uri: redirectUri,
    });
    if (client.clientSecret) {
      form.set('client_secret', client.clientSecret);
    }

    const tokenRes = await this.fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });

    if (!tokenRes.ok) {
      const txt = await tokenRes.text().catch(() => '');
      throw new Error(`Error intercambiando token OAuth2 (HTTP ${tokenRes.status}): ${txt.slice(0, 160)}`);
    }

    const tokenJson = (await tokenRes.json()) as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
      scope?: string;
    };

    const existing = this.getStoredTokens();
    const tokens: GoogleOAuthTokens = {
      accessToken: tokenJson.access_token,
      refreshToken: tokenJson.refresh_token || existing?.refreshToken || '',
      expiresAt: Date.now() + Math.max(60, (tokenJson.expires_in || 3600) - 60) * 1000,
      scope: tokenJson.scope || GOOGLE_CALENDAR_SCOPE,
    };

    if (!tokens.refreshToken) {
      throw new Error('Google no devolvió refresh_token. Revocá el permiso previo e intentá nuevamente.');
    }

    this.vault.setSecret(OAUTH_TOKENS_VAULT_KEY, JSON.stringify(tokens));
    return tokens;
  }

  async getValidAccessToken(): Promise<string> {
    const tokens = this.getStoredTokens();
    const client = this.getClientConfig();
    if (!tokens || !client) {
      throw new Error('Google Calendar no está conectado.');
    }

    if (Date.now() < tokens.expiresAt) {
      return tokens.accessToken;
    }

    const form = new URLSearchParams({
      client_id: client.clientId,
      refresh_token: tokens.refreshToken,
      grant_type: 'refresh_token',
    });
    if (client.clientSecret) {
      form.set('client_secret', client.clientSecret);
    }

    const res = await this.fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    });

    if (!res.ok) {
      throw new Error(`No se pudo renovar la sesión de Google Calendar (HTTP ${res.status}).`);
    }

    const data = (await res.json()) as { access_token: string; expires_in?: number };
    const refreshed: GoogleOAuthTokens = {
      ...tokens,
      accessToken: data.access_token,
      expiresAt: Date.now() + Math.max(60, (data.expires_in || 3600) - 60) * 1000,
    };
    this.vault.setSecret(OAUTH_TOKENS_VAULT_KEY, JSON.stringify(refreshed));
    return refreshed.accessToken;
  }
}
