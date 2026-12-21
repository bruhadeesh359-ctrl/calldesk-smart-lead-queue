import { z } from "zod";

/**
 * CallDesk stores ONLY synthetic masked phone display values.
 * Real or complete phone numbers are never stored or required.
 */
export const MASKED_PHONE_PATTERN = /^\+91 XXXXX [0-9]{4}$/;

export const MaskedPhoneSchema = z
  .string()
  .regex(
    MASKED_PHONE_PATTERN,
    "Phone must use synthetic masked format: +91 XXXXX 0123",
  );

export type MaskedPhone = z.infer<typeof MaskedPhoneSchema>;

export function isValidMaskedPhone(value: string): value is MaskedPhone {
  return MASKED_PHONE_PATTERN.test(value);
}

export function extractMaskedPhoneLast4(phoneMasked: MaskedPhone): string {
  if (!isValidMaskedPhone(phoneMasked)) {
    throw new Error(`Invalid masked phone value: "${phoneMasked}"`);
  }
  return phoneMasked.slice(-4);
}

/**
 * Matches a search query against the masked display string or trailing 4 digits.
 * Intentionally ignores queries containing more than 4 digits so callers cannot
 * probe unmasked numbers.
 */
export function matchesMaskedPhoneQuery(
  phoneMasked: string,
  rawQuery: string,
): boolean {
  if (!isValidMaskedPhone(phoneMasked)) {
    return false;
  }
  const query = rawQuery.trim();
  if (query.length === 0) {
    return false;
  }
  const digitCount = query.replace(/\D/g, "").length;
  if (digitCount > 4) {
    return false;
  }
  const last4 = phoneMasked.slice(-4);
  if (/^[0-9]{1,4}$/.test(query)) {
    return last4.includes(query);
  }
  return phoneMasked.toLowerCase().includes(query.toLowerCase());
}
