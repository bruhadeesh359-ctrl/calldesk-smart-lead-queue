import "server-only";
import { createHash, timingSafeEqual } from "node:crypto";

function sha256Digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * Constant-time PIN verification.
 * Both inputs are SHA-256 digested first so `timingSafeEqual` always compares
 * fixed 32-byte buffers, avoiding any PIN-length timing leak.
 */
export function verifyPin(
  submittedPin: string,
  configuredPin: string,
): boolean {
  if (
    typeof submittedPin !== "string" ||
    typeof configuredPin !== "string" ||
    submittedPin.length === 0 ||
    configuredPin.length === 0
  ) {
    return false;
  }
  const submittedHash = sha256Digest(submittedPin);
  const configuredHash = sha256Digest(configuredPin);
  return timingSafeEqual(submittedHash, configuredHash);
}
