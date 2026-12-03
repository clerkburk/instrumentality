## The INSTRUMENTALITY project (concept)
A esm-only utility library for TypeScript/Node.js to handle file I/O

![white title](./assets/titleLight.webp)

#
### What is this?
An abstraction layer (thin wrapper around node.js fs) with additional guardrails. There are also optional bonus features


#
### How to use
```sh
npm install instrumentality
```
then
```ts
import * as inr from "instrumentality" // Filesystem using Node.js (if available, deno 2 support is experimental)
import * as ins from "instrumentality/base" // Base
import * as ind from "instrumentality/dom" // Browser (if available)
```

### File encryption

`File.gibberishify(folder, name)` encrypts a file incrementally with AES-256-GCM and returns its key. Store the key separately; losing it makes the file unrecoverable. `File.degibberishify(key, folder, name)` restores the file. Synchronous versions are also available.

The output contains the IV, ciphertext, and authentication tag. Existing destination files are not overwritten. The destination filesystem must support hard links. Input data is limited to 2^36 - 32 bytes per AES-GCM operation.

Decryption writes plaintext to a temporary file in the destination directory and publishes it only after authentication succeeds. Ensure the directory permissions or ACLs protect this temporary plaintext. Temporary files can remain after a process crash; deleting them does not guarantee secure erasure.


#
### Other things
...?


#
### LICENSE
MIT