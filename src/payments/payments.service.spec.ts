import { createHash } from "node:crypto";
import { ConflictException } from "@nestjs/common";
import { Model } from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PaymentsService } from "./payments.service.js";
import {
  Payment,
  PaymentDocument,
  PaymentStatus,
} from "./schemas/payment.schema.js";

const clientIdempotencyKey = "client-key-1";
const amount = 1200;

function hashAmount(value: number): string {
  return createHash("sha256")
    .update(JSON.stringify({ amount: value }))
    .digest("hex");
}

function paymentRecord(overrides: Partial<Payment> = {}): PaymentDocument {
  return {
    amount,
    status: PaymentStatus.Processing,
    clientIdempotencyKey,
    gatewayIdempotencyKey: "gateway-key-1",
    requestHash: hashAmount(amount),
    ...overrides,
  } as PaymentDocument;
}

function duplicateKeyError(): Error & { code: number } {
  return Object.assign(new Error("duplicate key"), { code: 11000 });
}

describe("PaymentsService", () => {
  let service: PaymentsService;
  let paymentModel: {
    create: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    paymentModel = {
      create: vi.fn(),
      findOne: vi.fn(),
    };
    service = new PaymentsService(
      paymentModel as unknown as Model<PaymentDocument>,
    );
  });

  it("creates a processing payment with a deterministic request hash", async () => {
    const createdPayment = paymentRecord();
    paymentModel.findOne.mockReturnValue({
      exec: vi.fn().mockResolvedValue(null),
    });
    paymentModel.create.mockResolvedValue(createdPayment);

    const result = await service.createPayment(amount, clientIdempotencyKey);

    expect(result).toBe(createdPayment);
    expect(paymentModel.create).toHaveBeenCalledWith({
      amount,
      status: PaymentStatus.Processing,
      clientIdempotencyKey,
      gatewayIdempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/i),
      requestHash: hashAmount(amount),
    });
  });

  it("returns an existing payment for the same key and request", async () => {
    const existingPayment = paymentRecord();
    paymentModel.findOne.mockReturnValue({
      exec: vi.fn().mockResolvedValue(existingPayment),
    });

    const result = await service.createPayment(amount, clientIdempotencyKey);

    expect(result).toBe(existingPayment);
    expect(paymentModel.create).not.toHaveBeenCalled();
  });

  it("throws conflict when a key is reused with a different amount", async () => {
    const existingPayment = paymentRecord({
      requestHash: hashAmount(amount + 1),
    });
    paymentModel.findOne.mockReturnValue({
      exec: vi.fn().mockResolvedValue(existingPayment),
    });

    await expect(
      service.createPayment(amount, clientIdempotencyKey),
    ).rejects.toBeInstanceOf(ConflictException);
    expect(paymentModel.create).not.toHaveBeenCalled();
  });

  it("returns the stored payment when concurrent identical creates hit E11000", async () => {
    let lookupCount = 0;
    let storedPayment: PaymentDocument | null = null;

    paymentModel.findOne.mockImplementation(() => ({
      exec: vi.fn().mockImplementation(async () => {
        lookupCount += 1;
        return lookupCount <= 2 ? null : storedPayment;
      }),
    }));
    paymentModel.create.mockImplementation(async (attributes) => {
      if (storedPayment) {
        throw duplicateKeyError();
      }

      storedPayment = paymentRecord(attributes);
      return storedPayment;
    });

    const results = await Promise.all([
      service.createPayment(amount, clientIdempotencyKey),
      service.createPayment(amount, clientIdempotencyKey),
    ]);

    expect(results[0]).toBe(storedPayment);
    expect(results[1]).toBe(storedPayment);
    expect(results[0].gatewayIdempotencyKey).toBe(
      results[1].gatewayIdempotencyKey,
    );
    expect(paymentModel.create).toHaveBeenCalledTimes(2);
  });

  it("throws conflict when concurrent duplicate creates have different amounts", async () => {
    let lookupCount = 0;
    let storedPayment: PaymentDocument | null = null;

    paymentModel.findOne.mockImplementation(() => ({
      exec: vi.fn().mockImplementation(async () => {
        lookupCount += 1;
        return lookupCount <= 2 ? null : storedPayment;
      }),
    }));
    paymentModel.create.mockImplementation(async (attributes) => {
      if (storedPayment) {
        throw duplicateKeyError();
      }

      storedPayment = paymentRecord(attributes);
      return storedPayment;
    });

    const results = await Promise.allSettled([
      service.createPayment(amount, clientIdempotencyKey),
      service.createPayment(amount + 1, clientIdempotencyKey),
    ]);

    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    const rejected = results.find((result) => result.status === "rejected");
    expect(rejected?.status).toBe("rejected");
    if (rejected?.status === "rejected") {
      expect(rejected.reason).toBeInstanceOf(ConflictException);
    }
  });
});
