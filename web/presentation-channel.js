export const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
export const audienceChannel = session => new BroadcastChannel('defence-studio.audience.' + session);

const curve = { name: 'ECDSA', namedCurve: 'P-256' };
const signatureAlgorithm = { name: 'ECDSA', hash: 'SHA-256' };
const publicKeyFormat = /^[A-Za-z0-9_-]{87}$/;
const encoder = new TextEncoder();
const maxMessageLength = 4 * 1024 * 1024;
export const laserLifetime = 900;

function keyFragment(bytes) {
  return btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export async function createPresentationSigner() {
  const { privateKey, publicKey } = await crypto.subtle.generateKey(curve, false, ['sign', 'verify']);
  return {
    publicKey: keyFragment(await crypto.subtle.exportKey('raw', publicKey)),
    async sign(message) {
      const body = JSON.stringify(message);
      const signature = await crypto.subtle.sign(signatureAlgorithm, privateKey, encoder.encode(body));
      return { body, signature };
    },
  };
}

export async function createPresentationVerifier(publicKey) {
  if (typeof publicKey !== 'string' || !publicKeyFormat.test(publicKey)) return null;
  try {
    const bytes = Uint8Array.from(atob(publicKey.replaceAll('-', '+').replaceAll('_', '/')), character => character.charCodeAt(0));
    const key = await crypto.subtle.importKey('raw', bytes, curve, false, ['verify']);
    return async packet => {
      if (typeof packet?.body !== 'string' || packet.body.length > maxMessageLength ||
          !(packet.signature instanceof ArrayBuffer) || packet.signature.byteLength !== 64) return null;
      try {
        const valid = await crypto.subtle.verify(signatureAlgorithm, key, packet.signature, encoder.encode(packet.body));
        return valid ? JSON.parse(packet.body) : null;
      } catch {
        return null;
      }
    };
  } catch {
    return null;
  }
}
