import { describe, expect, it } from "vitest";
import { isCreatePaymentDto } from "./create-payment.dto.js";

describe("CreatePaymentDto", () => {
  it("accepts a positive finite numeric amount", () => {
    expect(isCreatePaymentDto({ amount: 125.5 })).toBe(true);
  });

  it.each([
    ["missing amount", {}],
    ["string amount", { amount: "100" }],
    ["zero amount", { amount: 0 }],
    ["negative amount", { amount: -1 }],
    ["non-finite amount", { amount: Number.POSITIVE_INFINITY }],
    ["additional field", { amount: 100, clientIdempotencyKey: "key" }],
  ])("rejects %s", (_description, payload) => {
    expect(isCreatePaymentDto(payload)).toBe(false);
  });
});
