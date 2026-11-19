import { createHash, randomBytes } from 'node:crypto';

/**
 * Login com Google (OpenID Connect, fluxo de código com PKCE), sem biblioteca.
 *
 * O navegador vai ao Google e volta com um `code`; a API troca o code pelo `id_token` direto no
 * servidor do Google, por HTTPS, com o segredo do cliente. Por vir direto do Google nesse canal, o
 * token não precisa ter a assinatura conferida (documentação do Google, "Obtain user information
 * from the ID token"); conferimos emissor, público, validade e o nonce.
 */
export interface GoogleProfile {
  sub: string;
  email: string;
  emailVerified: boolean;
  name: string | null;
  picture: string | null;
  nonce: string | null;
}

export interface OAuthProvider {
  authUrl(o: { state: string; codeChallenge: string; nonce: string; redirectUri: string }): string;
  exchange(o: { code: string; codeVerifier: string; redirectUri: string }): Promise<GoogleProfile>;
}

export const pkce = () => {
  const verifier = randomBytes(32).toString('base64url');
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') };
};

export function googleOAuth(o: { clientId: string; clientSecret: string; fetch?: typeof fetch; now?: () => number }): OAuthProvider {
  const f = o.fetch ?? fetch;
  const now = o.now ?? Date.now;
  return {
    authUrl({ state, codeChallenge, nonce, redirectUri }) {
      const q = new URLSearchParams({
        client_id: o.clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: 'openid email profile',
        state,
        nonce,
        code_challenge: codeChallenge,
        code_challenge_method: 'S256',
        prompt: 'select_account',
      });
      return `https://accounts.google.com/o/oauth2/v2/auth?${q}`;
    },
    async exchange({ code, codeVerifier, redirectUri }) {
      const r = await f('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          code_verifier: codeVerifier,
          client_id: o.clientId,
          client_secret: o.clientSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!r.ok) throw new Error(`google: troca do código falhou (${r.status})`);
      const { id_token } = (await r.json()) as { id_token?: string };
      const part = id_token?.split('.')[1];
      if (!part) throw new Error('google: resposta sem id_token');
      const c = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;
      if (c.iss !== 'https://accounts.google.com' && c.iss !== 'accounts.google.com') throw new Error('google: emissor inesperado');
      if (c.aud !== o.clientId) throw new Error('google: token para outro cliente');
      if (typeof c.exp !== 'number' || c.exp * 1000 < now()) throw new Error('google: token expirado');
      if (typeof c.sub !== 'string' || typeof c.email !== 'string') throw new Error('google: token sem sub ou e-mail');
      return {
        sub: c.sub,
        email: c.email,
        emailVerified: c.email_verified === true || c.email_verified === 'true',
        name: typeof c.name === 'string' ? c.name : null,
        picture: typeof c.picture === 'string' && c.picture.startsWith('https://') ? c.picture : null,
        nonce: typeof c.nonce === 'string' ? c.nonce : null,
      };
    },
  };
}
