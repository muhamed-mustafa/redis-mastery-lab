import { Model } from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PaymentEventProcessor } from "./payment-event-processor.service.js";
import {
  PaymentDocument,
  PaymentStatus,
} from "./schemas/payment.schema.js";
import { ProcessedEventDocument } from "./schemas/processed-event.schema.js";

const paymentId = "507f1f77bcf86cd799439011";

function validEvent(overrides: Record<string, unknown> = {}) {
  return {
    eventId: "event-id-1",
    eventType: "payment.created",
    aggregateId: paymentId,
    payload: {
      paymentId,
      amount: 1200,
      status: PaymentStatus.Processing,
    },
    ...overrides,
  };
}

function query<T>(result: T) {
  return {
    session: vi.fn().mockReturnThis(),
    exec: vi.fn().mockResolvedValue(result),
  };
}

describe("PaymentEventProcessor", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function setup() {
    const transactionProcessedEventQuery = query(null);
    const paymentQuery = query({ _id: paymentId });
    const processedEventModel = {
      findOne: vi.fn().mockReturnValue(transactionProcessedEventQuery),
      create: vi.fn().mockResolvedValue([]),
    };
    const paymentModel = {
      db: {
        startSession: vi.fn().mockResolvedValue({
          withTransaction: vi.fn(async (callback: () => Promise<unknown>) =>
            callback(),
          ),
          endSession: vi.fn().mockResolvedValue(undefined),
        }),
      },
      findById: vi.fn().mockReturnValue(paymentQuery),
    };
    const processor = new PaymentEventProcessor(
      paymentModel as unknown as Model<PaymentDocument>,
      processedEventModel as unknown as Model<ProcessedEventDocument>,
    );

    return {
      processor,
      paymentModel,
      paymentQuery,
      processedEventModel,
      transactionProcessedEventQuery,
    };
  }

  it("verifies the payment and records the event in the transaction", async () => {
    const {
      processor,
      paymentModel,
      paymentQuery,
      processedEventModel,
      transactionProcessedEventQuery,
    } = setup();

    await expect(processor.process(validEvent())).resolves.toBe("processed");

    expect(transactionProcessedEventQuery.session).toHaveBeenCalledOnce();
    expect(paymentModel.findById).toHaveBeenCalledWith(paymentId);
    expect(paymentQuery.session).toHaveBeenCalledOnce();
    expect(processedEventModel.create).toHaveBeenCalledWith(
      [{ eventId: "event-id-1", eventType: "payment.created" }],
      { session: expect.any(Object) },
    );
    expect(paymentModel.db.startSession).toHaveBeenCalledOnce();
    const session = await paymentModel.db.startSession.mock.results[0].value;
    expect(session.endSession).toHaveBeenCalledOnce();
  });

  it("returns duplicate without checking or modifying the payment again", async () => {
    const { processor, paymentModel, processedEventModel } = setup();
    processedEventModel.findOne.mockReturnValueOnce(
      query({ eventId: "event-id-1" }),
    );

    await expect(processor.process(validEvent())).resolves.toBe("duplicate");

    expect(paymentModel.findById).not.toHaveBeenCalled();
    expect(processedEventModel.create).not.toHaveBeenCalled();
  });

  it("rejects a missing payment without creating a processed marker", async () => {
    const { processor, paymentModel, processedEventModel } = setup();
    paymentModel.findById.mockReturnValueOnce(query(null));

    await expect(processor.process(validEvent())).rejects.toThrow(
      "Payment not found",
    );
    expect(processedEventModel.create).not.toHaveBeenCalled();
    const session = await paymentModel.db.startSession.mock.results[0].value;
    expect(session.endSession).toHaveBeenCalledOnce();
  });

  it("rejects unsupported or malformed events before starting a session", async () => {
    const { processor, paymentModel } = setup();

    await expect(
      processor.process(validEvent({ eventType: "payment.updated" })),
    ).rejects.toThrow("Unsupported payment event type");
    await expect(
      processor.process(
        validEvent({ payload: { paymentId, amount: -1, status: "processing" } }),
      ),
    ).rejects.toThrow("payload is invalid");

    expect(paymentModel.db.startSession).not.toHaveBeenCalled();
  });

  it("returns duplicate after a duplicate-key race only when the event exists", async () => {
    const { processor, processedEventModel } = setup();
    const duplicateError = Object.assign(new Error("duplicate key"), {
      code: 11000,
    });
    processedEventModel.create.mockRejectedValueOnce(duplicateError);
    processedEventModel.findOne
      .mockReturnValueOnce(query(null))
      .mockReturnValueOnce(query({ eventId: "event-id-1" }));

    await expect(processor.process(validEvent())).resolves.toBe("duplicate");
    expect(processedEventModel.findOne).toHaveBeenCalledTimes(2);
    expect(processedEventModel.findOne).toHaveBeenNthCalledWith(2, {
      eventId: "event-id-1",
    });
  });

  it("rethrows a duplicate-key error when the event was not recorded", async () => {
    const { processor, processedEventModel } = setup();
    const duplicateError = Object.assign(new Error("unrelated duplicate"), {
      code: 11000,
    });
    processedEventModel.create.mockRejectedValueOnce(duplicateError);
    processedEventModel.findOne
      .mockReturnValueOnce(query(null))
      .mockReturnValueOnce(query(null));

    await expect(processor.process(validEvent())).rejects.toBe(duplicateError);
  });

  it("ends the session and propagates ProcessedEvent creation failures", async () => {
    const { processor, paymentModel, processedEventModel } = setup();
    processedEventModel.create.mockRejectedValueOnce(
      new Error("processed event insert failed"),
    );

    await expect(processor.process(validEvent())).rejects.toThrow(
      "processed event insert failed",
    );
    const session = await paymentModel.db.startSession.mock.results[0].value;
    expect(session.endSession).toHaveBeenCalledOnce();
  });
});
