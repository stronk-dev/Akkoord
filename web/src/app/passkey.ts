// Passkeys in the browser (DESIGN §6.3): the server sends WebAuthn options
// with base64url fields; this turns them into what navigator.credentials
// wants, and the answers back into base64url JSON. Pure helpers (b64url) are
// tested in passkey.test.ts.

/** base64url without padding. */
export function toB64u(b: ArrayBuffer | Uint8Array): string {
  const u = b instanceof Uint8Array ? b : new Uint8Array(b);
  let s = '';
  for (const c of u) s += String.fromCharCode(c);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function fromB64u(s: string): Uint8Array<ArrayBuffer> {
  const t = s.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(t + '='.repeat((4 - t.length % 4) % 4));
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Does this browser do passkeys at all? */
export const passkeysHere = () => typeof window !== 'undefined' && !!window.PublicKeyCredential && !!navigator.credentials;

/** Can the browser offer passkeys in a field's autofill (conditional mediation)? */
export async function autofillHere(): Promise<boolean> {
  try { return passkeysHere() && !!(await (PublicKeyCredential as any).isConditionalMediationAvailable?.()) } catch { return false }
}

interface Cred { type: string; id: string; transports?: string[] }
const creds = (l?: Cred[]) => (l ?? []).map(c => ({ type: 'public-key' as const, id: fromB64u(c.id) }));

/** navigator.credentials.create() from the server's registration options. */
export async function createPasskey(o: any): Promise<{ clientDataJSON: string; attestationObject: string }> {
  const c = await navigator.credentials.create({ publicKey: {
    challenge: fromB64u(o.challenge), rp: o.rp,
    user: { id: fromB64u(o.user.id), name: o.user.name, displayName: o.user.displayName },
    pubKeyCredParams: o.pubKeyCredParams, excludeCredentials: creds(o.excludeCredentials),
    authenticatorSelection: o.authenticatorSelection, attestation: o.attestation, timeout: o.timeout,
  } }) as PublicKeyCredential | null;
  if (!c) throw new Error('cancelled');
  const r = c.response as AuthenticatorAttestationResponse;
  return { clientDataJSON: toB64u(r.clientDataJSON), attestationObject: toB64u(r.attestationObject) };
}

/** navigator.credentials.get() from the server's sign-in or re-auth options.
 *  conditional: wait in the username field's autofill instead of a dialog. */
export async function getAssertion(o: any, signal?: AbortSignal, conditional = false) {
  const a = await navigator.credentials.get({
    publicKey: { challenge: fromB64u(o.challenge), rpId: o.rpId, allowCredentials: creds(o.allowCredentials), userVerification: o.userVerification, timeout: o.timeout },
    ...(conditional ? { mediation: 'conditional' as CredentialMediationRequirement } : {}), signal,
  }) as PublicKeyCredential | null;
  if (!a) throw new Error('cancelled');
  const r = a.response as AuthenticatorAssertionResponse;
  return { id: toB64u(a.rawId), clientDataJSON: toB64u(r.clientDataJSON), authenticatorData: toB64u(r.authenticatorData),
    signature: toB64u(r.signature), userHandle: r.userHandle ? toB64u(r.userHandle) : '' };
}

/** A name for a new passkey: the device it is made on. */
export function deviceName(ua = navigator.userAgent): string {
  const sys = ['iPhone', 'iPad', 'Android', 'Windows', 'Macintosh', 'Linux'].find(s => ua.includes(s));
  const br = /Edg\//.test(ua) ? 'Edge' : /Firefox\/|FxiOS/.test(ua) ? 'Firefox' : /Chrome\/|CriOS/.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  return sys ? `${br} op ${sys === 'Macintosh' ? 'Mac' : sys}` : br;
}
