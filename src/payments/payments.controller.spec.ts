import { ConflictException } from "@nestjs/common";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PaymentsController } from "./payments.controller.js";
import { PaymentsService } from "./payments.service.js";
import type { PaymentDocument } from "./schemas/payment.schema.js";

describe("PaymentsController", () => {
  let controller: PaymentsController;
  const paymentsService = {
    createPayment: vi.fn(),
  };

  beforeEach(() => {
    vi.resetAllMocks();
    controller = new PaymentsController(
      paymentsService as unknown as PaymentsService,
    );
  });

  it("creates a payment from the body and idempotency header", async () => {
    const payment = { amount: 1200 } as PaymentDocument;
    paymentsService.createPayment.mockResolvedValue(payment);

    await expect(
      controller.createPayment({ amount: 1200 }, "client-key-1"),
    ).resolves.toBe(payment);
    expect(paymentsService.createPayment).toHaveBeenCalledWith(
      1200,
      "client-key-1",
    );
  });

  it.each([undefined, "", "  "])(
    "rejects a missing or blank Idempotency-Key header (%s)",
    async (idempotencyKey) => {
      await expect(
        controller.createPayment({ amount: 1200 }, idempotencyKey),
      ).rejects.toMatchObject({ status: 400 });
      expect(paymentsService.createPayment).not.toHaveBeenCalled();
    },
  );

  it("propagates a service ConflictException", async () => {
    const conflict = new ConflictException("Idempotency conflict");
    paymentsService.createPayment.mockRejectedValue(conflict);

    await expect(
      controller.createPayment({ amount: 1200 }, "client-key-1"),
    ).rejects.toBe(conflict);
  });
});
