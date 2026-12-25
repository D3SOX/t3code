import { sha256 } from "@noble/hashes/sha2";
import * as Hex from "effect/encoding/Hex";

/** Lets a device recognize its own relay pushes without the push naming the account. */
export const hashTelemetryId = (value: string): string =>
  Hex.encode(sha256(new TextEncoder().encode(value)));
