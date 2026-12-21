import { describe, expect, it } from "vitest";
import {
  MaskedPhoneSchema,
  extractMaskedPhoneLast4,
  isValidMaskedPhone,
  matchesMaskedPhoneQuery,
} from "@/lib/domain/phone";

describe("masked phone validation", () => {
  it("accepts synthetic masked phone format", () => {
    expect(isValidMaskedPhone("+91 XXXXX 0101")).toBe(true);
    expect(MaskedPhoneSchema.safeParse("+91 XXXXX 9999").success).toBe(true);
  });

  it.each([
    "+919876543210",
    "9876543210",
    "+91 98765 43210",
    "+91 xxxxx 0101",
    "+91 XXXX 0101",
    "+91 XXXXX 010",
    "+91 XXXXX 01011",
    "+91 XXXXX 01A1",
    "+1 XXXXX 0101",
    "+91XXXXX0101",
    "",
  ])("rejects invalid or unmasked phone value: %s", (value) => {
    expect(isValidMaskedPhone(value)).toBe(false);
    expect(MaskedPhoneSchema.safeParse(value).success).toBe(false);
  });

  it("extracts trailing 4 digits and rejects invalid input", () => {
    expect(extractMaskedPhoneLast4("+91 XXXXX 4821")).toBe("4821");
    expect(() =>
      extractMaskedPhoneLast4("+919876543210" as "+91 XXXXX 0101"),
    ).toThrow(/Invalid masked phone/);
  });

  it("matches trailing digits or masked display substring while blocking >4 digit probing", () => {
    expect(matchesMaskedPhoneQuery("+91 XXXXX 4821", "4821")).toBe(true);
    expect(matchesMaskedPhoneQuery("+91 XXXXX 4821", "82")).toBe(true);
    expect(matchesMaskedPhoneQuery("+91 XXXXX 4821", "xxxxx 48")).toBe(true);
    expect(matchesMaskedPhoneQuery("+91 XXXXX 4821", "9999")).toBe(false);
    expect(matchesMaskedPhoneQuery("+91 XXXXX 4821", "9876543210")).toBe(false);
    expect(matchesMaskedPhoneQuery("+91 XXXXX 4821", "54821")).toBe(false);
    expect(matchesMaskedPhoneQuery("+91 XXXXX 4821", "   ")).toBe(false);
  });
});
