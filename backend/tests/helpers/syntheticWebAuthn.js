"use strict";

// Test-only virtual authenticator. Production delegates protocol verification
// and option construction to SimpleWebAuthn.
const { createHash, generateKeyPairSync, sign, randomBytes } = require("node:crypto");
const { isoCBOR } = require("@simplewebauthn/server/helpers");

const sha = value => createHash("sha256").update(value).digest();
const b64 = value => Buffer.from(value).toString("base64url");

function authenticator(origin, rpID, { synced = false } = {}) {
  const backupFlags = synced ? 0x18 : 0;
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = publicKey.export({ format: "jwk" });
  const id = randomBytes(32);
  const key = Buffer.from(isoCBOR.encode(new Map([
    [1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, "base64url")], [-3, Buffer.from(jwk.y, "base64url")],
  ])));
  let counter = 0;
  const header = (flags, count) => {
    const result = Buffer.alloc(37);
    sha(rpID).copy(result);
    result[32] = flags;
    result.writeUInt32BE(count, 33);
    return result;
  };
  const clientData = (type, options, site) => Buffer.from(JSON.stringify({
    type, challenge: options.challenge, origin: site, crossOrigin: false,
  }));
  return {
    register(options) {
      const authData = Buffer.concat([header(0x45 | backupFlags, 0), Buffer.alloc(16), Buffer.from([0, id.length]), id, key]);
      const attestation = isoCBOR.encode(new Map([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]));
      return {
        id: b64(id), rawId: b64(id), type: "public-key", clientExtensionResults: {},
        response: { clientDataJSON: b64(clientData("webauthn.create", options, origin)), attestationObject: b64(attestation) },
      };
    },
    assert(options, { site = origin, previous = false } = {}) {
      if (!previous) counter++;
      const authData = header(0x05 | backupFlags, counter);
      const client = clientData("webauthn.get", options, site);
      const signature = sign("sha256", Buffer.concat([authData, sha(client)]), privateKey);
      return {
        id: b64(id), rawId: b64(id), type: "public-key", clientExtensionResults: {},
        response: { authenticatorData: b64(authData), clientDataJSON: b64(client), signature: b64(signature) },
      };
    },
  };
}
module.exports = { authenticator };
