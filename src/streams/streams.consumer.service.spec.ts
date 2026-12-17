import { afterEach, describe, expect, it, vi } from "vitest";
import { PaymentEventProcessor } from "../payments/payment-event-processor.service.js";
import { PaymentStatus } from "../payments/schemas/payment.schema.js";
import { RedisService } from "../redis/redis.service.js";
import { StreamsConsumerService } from "./streams.consumer.service.js";

const STREAM_NAME = "payments:events";
const CONSUMER_GROUP = "payment-workers";
const PAYMENT_ID = "507f1f77bcf86cd799439011";

function fields(overrides: Record<string, string> = {}) {
  return {
    eventId: "event-id-1",
    eventType: "payment.created",
    aggregateId: PAYMENT_ID,
    payload: JSON.stringify({
      paymentId: PAYMENT_ID,
      amount: 500,
      status: PaymentStatus.Processing,
    }),
    ...overrides,
  };
}

function setup() {
  const redisService = new RedisService();
  const paymentEventProcessor = {
    process: vi.fn().mockResolvedValue("processed"),
  } as unknown as PaymentEventProcessor;
  const service = new StreamsConsumerService(
    redisService,
    paymentEventProcessor,
  );
  const xAck = vi
    .spyOn(service["consumer"], "xAck")
    .mockResolvedValue(1);
  const xAutoClaim = vi
    .spyOn(service["consumer"], "xAutoClaim")
    .mockResolvedValue({
      nextId: "0-0",
      messages: [],
      deletedMessages: [],
    });

  return { redisService, paymentEventProcessor, service, xAck, xAutoClaim };
}

async function readOneMessage(
  service: StreamsConsumerService,
  message: { id: string; message: Record<string, string> },
): Promise<void> {
  vi.spyOn(service["consumer"], "xReadGroup")
    .mockResolvedValueOnce([
      { name: STREAM_NAME, messages: [message] },
    ])
    .mockImplementationOnce(async () => {
      service["isStopping"] = true;
      return null;
    });

  await service["consume"]();
}

describe("StreamsConsumerService", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("processes a new message before acknowledging it", async () => {
    const { redisService, paymentEventProcessor, service, xAck } = setup();
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const message = { id: "1-0", message: fields() };

    await readOneMessage(service, message);

    expect(paymentEventProcessor.process).toHaveBeenCalledWith({
      eventId: "event-id-1",
      eventType: "payment.created",
      aggregateId: PAYMENT_ID,
      payload: {
        paymentId: PAYMENT_ID,
        amount: 500,
        status: PaymentStatus.Processing,
      },
    });
    expect(xAck).toHaveBeenCalledWith(STREAM_NAME, CONSUMER_GROUP, "1-0");
    expect(paymentEventProcessor.process.mock.invocationCallOrder[0]).toBeLessThan(
      xAck.mock.invocationCallOrder[0],
    );
    expect(log).toHaveBeenCalledWith("Processed payment event:", "1-0");

    await service.onModuleDestroy();
    await redisService.onModuleDestroy();
  });

  it("acknowledges duplicate events after the processor reports duplicate", async () => {
    const { redisService, paymentEventProcessor, service, xAck } = setup();
    paymentEventProcessor.process = vi.fn().mockResolvedValue("duplicate");
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await readOneMessage(service, { id: "2-0", message: fields() });

    expect(paymentEventProcessor.process).toHaveBeenCalledOnce();
    expect(xAck).toHaveBeenCalledWith(STREAM_NAME, CONSUMER_GROUP, "2-0");
    expect(paymentEventProcessor.process.mock.invocationCallOrder[0]).toBeLessThan(
      xAck.mock.invocationCallOrder[0],
    );
    expect(log).toHaveBeenCalledWith(
      "Acknowledged duplicate payment event:",
      "2-0",
    );

    await service.onModuleDestroy();
    await redisService.onModuleDestroy();
  });

  it("leaves a message unacknowledged when processing fails", async () => {
    const { redisService, paymentEventProcessor, service, xAck } = setup();
    paymentEventProcessor.process = vi
      .fn()
      .mockRejectedValue(new Error("processor unavailable"));
    vi.spyOn(console, "error").mockImplementation(() => undefined);

    await readOneMessage(service, { id: "3-0", message: fields() });

    expect(paymentEventProcessor.process).toHaveBeenCalledOnce();
    expect(xAck).not.toHaveBeenCalled();

    await service.onModuleDestroy();
    await redisService.onModuleDestroy();
  });

  it.each([
    ["invalid JSON", fields({ payload: "not-json" })],
    ["missing eventId", fields({ eventId: "" })],
  ] as const)(
    "does not process or acknowledge a message with %s",
    async (_case, messageFields) => {
      const { redisService, paymentEventProcessor, service, xAck } = setup();
      vi.spyOn(console, "error").mockImplementation(() => undefined);

      await readOneMessage(service, { id: "4-0", message: messageFields });

      expect(paymentEventProcessor.process).not.toHaveBeenCalled();
      expect(xAck).not.toHaveBeenCalled();

      await service.onModuleDestroy();
      await redisService.onModuleDestroy();
    },
  );

  it("continues XAUTOCLAIM cursors and processes recovered messages", async () => {
    const { redisService, paymentEventProcessor, service, xAck, xAutoClaim } =
      setup();
    xAutoClaim
      .mockResolvedValueOnce({
        nextId: "5-0",
        messages: [{ id: "5-1", message: fields() }],
        deletedMessages: [],
      })
      .mockResolvedValueOnce({
        nextId: "0-0",
        messages: [],
        deletedMessages: [],
      });
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);

    await service["recoverPendingMessages"]();

    expect(xAutoClaim).toHaveBeenNthCalledWith(
      1,
      STREAM_NAME,
      CONSUMER_GROUP,
      "worker-1",
      60_000,
      "0-0",
      { COUNT: 10 },
    );
    expect(xAutoClaim).toHaveBeenNthCalledWith(
      2,
      STREAM_NAME,
      CONSUMER_GROUP,
      "worker-1",
      60_000,
      "5-0",
      { COUNT: 10 },
    );
    expect(paymentEventProcessor.process).toHaveBeenCalledOnce();
    expect(xAck).toHaveBeenCalledWith(STREAM_NAME, CONSUMER_GROUP, "5-1");
    expect(log).toHaveBeenCalledWith(
      "Recovered pending payment event:",
      "5-1",
      fields(),
    );

    await service.onModuleDestroy();
    await redisService.onModuleDestroy();
  });
});
