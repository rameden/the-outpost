// Prints which "jose" a process got: the package, or a file a tsconfig.json's "paths" sent the
// import to (tests/integration/env.test.ts).
import * as jose from "jose";

console.log((jose as { planted?: boolean }).planted ? "planted" : "jose");
