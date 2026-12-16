import { createHash } from "node:crypto";
import { ConflictException } from "@nestjs/common";
import { Model } from "mongoose";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PaymentsService } from "./payments.service.js";
import {
  OutboxEventDocument,
  OutboxEventStatus,
} from "./schemas/outbox-event.schema.js";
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
    _id: { toString: () => "payment-id-1" },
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
    db: { startSession: ReturnType<typeof vi.fn> };
  };
  let outboxEventModel: { create: ReturnType<typeof vi.fn> };
  let session: {
    withTransaction: ReturnType<typeof vi.fn>;
    endSession: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    session = {
      withTransaction: vi.fn(async (callback: () => Promise<unknown>) =>
        callback(),
      ),
      endSession: vi.fn().mockResolvedValue(undefined),
    };
    paymentModel = {
      create: vi.fn(),
      findOne: vi.fn(),
      db: { startSession: vi.fn().mockResolvedValue(session) },
    };
    outboxEventModel = { create: vi.fn().mockResolvedValue([]) };
    service = new PaymentsService(
      paymentModel as unknown as Model<PaymentDocument>,
      outboxEventModel as unknown as Model<OutboxEventDocument>,
    );
  });

  it("creates a payment and pending outbox event in one transaction", async () => {
    const createdPayment = paymentRecord();
    paymentModel.findOne.mockReturnValue({
      exec: vi.fn().mockResolvedValue(null),
    });
    paymentModel.create.mockResolvedValue([createdPayment]);

    const result = await service.createPayment(amount, clientIdempotencyKey);

    expect(result).toBe(createdPayment);
    expect(session.withTransaction).toHaveBeenCalledOnce();
    expect(paymentModel.create).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          amount,
          status: PaymentStatus.Processing,
          clientIdempotencyKey,
          gatewayIdempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/i),
          requestHash: hashAmount(amount),
        }),
      ],
      { session },
    );
    expect(outboxEventModel.create).toHaveBeenCalledWith(
      [
        expect.objectContaining({
          eventId: expect.stringMatching(/^[0-9a-f-]{36}$/i),
          eventType: "payment.created",
          aggregateId: "payment-id-1",
          payload: {
            paymentId: "payment-id-1",
            amount,
            status: PaymentStatus.Processing,
          },
          status: OutboxEventStatus.Pending,
        }),
      ],
      { session },
    );
    expect(session.endSession).toHaveBeenCalledOnce();
  });

  it("returns an existing payment without creating another outbox event", async () => {
    const existingPayment = paymentRecord();
    paymentModel.findOne.mockReturnValue({
      exec: vi.fn().mockResolvedValue(existingPayment),
    });

    const result = await service.createPayment(amount, clientIdempotencyKey);

    expect(result).toBe(existingPayment);
    expect(paymentModel.create).not.toHaveBeenCalled();
    expect(outboxEventModel.create).not.toHaveBeenCalled();
    expect(paymentModel.db.startSession).not.toHaveBeenCalled();
  });

  it("throws conflict when a key is reused with a different request", async () => {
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
    expect(outboxEventModel.create).not.toHaveBeenCalled();
  });

  it("returns the winner after concurrent identical creates hit E11000", async () => {
    let lookupCount = 0;
    let storedPayment: PaymentDocument | null = null;

    paymentModel.findOne.mockImplementation(() => ({
      exec: vi.fn().mockImplementation(async () => {
        lookupCount += 1;
        return lookupCount <= 2 ? null : storedPayment;
      }),
    }));
    paymentModel.create.mockImplementation(async ([attributes]) => {
      if (storedPayment) {
        throw duplicateKeyError();
      }

      storedPayment = paymentRecord(attributes);
      return [storedPayment];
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
    expect(outboxEventModel.create).toHaveBeenCalledOnce();
  });

  it("returns conflict when concurrent duplicate creates use different amounts", async () => {
    let lookupCount = 0;
    let storedPayment: PaymentDocument | null = null;

    paymentModel.findOne.mockImplementation(() => ({
      exec: vi.fn().mockImplementation(async () => {
        lookupCount += 1;
        return lookupCount <= 2 ? null : storedPayment;
      }),
    }));
    paymentModel.create.mockImplementation(async ([attributes]) => {
      if (storedPayment) {
        throw duplicateKeyError();
      }

      storedPayment = paymentRecord(attributes);
      return [storedPayment];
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
