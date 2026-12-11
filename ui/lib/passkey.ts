import { api, ApiError } from "./http";

export type Passkey = { id: string; name: string; created_at: string };

// The server sends WebAuthn options as JSON ({ publicKey }); the browser parses them and we send credential.toJSON() back.
export const canSignInWithPasskey = () => typeof globalThis.PublicKeyCredential?.parseRequestOptionsFromJSON === "function";
export const canAddPasskey = () => typeof globalThis.PublicKeyCredential?.parseCreationOptionsFromJSON === "function";

export async function signInWithPasskey() {
  const options = await api<{ publicKey: PublicKeyCredentialRequestOptionsJSON }>("/auth/passkey/login/begin", { method: "POST" });
  const credential = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options.publicKey) });
  if (!credential) throw new DOMException("No passkey chosen", "NotAllowedError");
  await api("/auth/passkey/login/finish", { method: "POST", body: JSON.stringify((credential as PublicKeyCredential).toJSON()) });
}

export async function addPasskey(name: string) {
  const options = await api<{ publicKey: PublicKeyCredentialCreationOptionsJSON }>("/auth/passkey/register/begin", { method: "POST" });
  const credential = await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options.publicKey) });
  if (!credential) throw new DOMException("No passkey created", "NotAllowedError");
  return api<Passkey>("/auth/passkey/register/finish?" + new URLSearchParams({ name }), {
    method: "POST", body: JSON.stringify((credential as PublicKeyCredential).toJSON()),
  });
}

/** A sentence for a failed passkey step: the server's message, or what the browser reported. */
export function passkeyError(error: unknown) {
  if (error instanceof ApiError) return error.message;
  if (error instanceof DOMException && error.name === "NotAllowedError") return "The passkey prompt closed before it finished.";
  if (error instanceof DOMException && error.name === "InvalidStateError") return "This device already holds a passkey for your account.";
  return "The browser could not use a passkey.";
}
