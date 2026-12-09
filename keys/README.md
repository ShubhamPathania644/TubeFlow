`extension.pem` (gitignored) is the private key whose public half is the `key` field
in `extension/manifest.json`. It pins the extension ID to `ofmjpjneiaiolchghmakjdemfnkkeooc`,
which the native messaging host manifest's `allowed_origins` depends on.
Keep it if you ever need to pack a .crx; unpacked development only needs the public key.
