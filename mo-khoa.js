// The lock. A random key locks the files. The account and the password lock that key (khoa.js).
const jxLock = (() => {
  const bytes = text => Uint8Array.from(atob(text), c => c.charCodeAt(0));
  const text = data => btoa(String.fromCharCode(...new Uint8Array(data)));
  async function fromPassword(user, pass, salt, rounds, use) {
    const secret = new TextEncoder().encode(JSON.stringify([user.trim().toLowerCase(), pass.normalize('NFC')]));
    const base = await crypto.subtle.importKey('raw', secret, 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, base,
      { name: 'AES-GCM', length: 256 }, false, [use]);
  }
  /** The key of the files as bytes. Throws when the account or the password is wrong. */
  async function open(user, pass, lock) {
    const key = await fromPassword(user, pass, bytes(lock.salt), lock.rounds, 'decrypt');
    return crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes(lock.iv) }, key, bytes(lock.key));
  }
  async function close(user, pass, fileKey, rounds) {
    const salt = crypto.getRandomValues(new Uint8Array(16)), iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await fromPassword(user, pass, salt, rounds, 'encrypt');
    return { rounds, salt: text(salt), iv: text(iv), key: text(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, fileKey)) };
  }
  return { open, close };
})();
