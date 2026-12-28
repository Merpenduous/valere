// Stands in for the phone's own encryption (expo-crypto) in tests, with the
// same shapes: AES-256-GCM as nonce, encrypted bytes and tag, one after another.
const { Buffer } = require('node:buffer');
const { createCipheriv, createDecipheriv, randomFillSync } = require('node:crypto');

class AESEncryptionKey {
  constructor(raw) {
    this.raw = raw;
  }
  static async import(raw) {
    if (raw.length !== 32) throw new Error('bad key');
    return new AESEncryptionKey(raw);
  }
}
class AESSealedData {
  constructor(box) {
    this.box = box;
  }
  static fromCombined(box) {
    return new AESSealedData(box);
  }
  async combined() {
    return this.box;
  }
}
const joined = (parts) => new Uint8Array(Buffer.concat(parts));

module.exports = {
  getRandomValues: (a) => randomFillSync(a),
  AESEncryptionKey,
  AESSealedData,
  async aesEncryptAsync(plain, key, { additionalData }) {
    const nonce = randomFillSync(new Uint8Array(12));
    const c = createCipheriv('aes-256-gcm', key.raw, nonce);
    c.setAAD(additionalData);
    return new AESSealedData(joined([nonce, c.update(plain), c.final(), c.getAuthTag()]));
  },
  async aesDecryptAsync({ box }, key, { additionalData }) {
    const d = createDecipheriv('aes-256-gcm', key.raw, box.subarray(0, 12));
    d.setAAD(additionalData);
    d.setAuthTag(box.subarray(box.length - 16));
    return joined([d.update(box.subarray(12, box.length - 16)), d.final()]);
  },
};
