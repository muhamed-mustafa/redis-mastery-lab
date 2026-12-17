import { Model } from "mongoose";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RedisService } from "../redis/redis.service.js";
import {
  OutboxEventDocument,
  OutboxEventStatus,
} from "../payments/schemas/outbox-event.schema.js";
import { OutboxPublisherService } from "./outbox-publisher.service.js";

function outboxEvent(overrides: Record<string, unknown> = {}) {
  return {
    _id: "outbox-id-1",
    eventId: "event-id-1",
    eventType: "payment.created",
    aggregateId: "payment-id-1",
    payload: { paymentId: "payment-id-1", amount: 1200 },
    ...overrides,
  } as OutboxEventDocument;
}

function createQuery<T>(result: T) {
  return {
    sort: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    exec: vi.fn().mockResolvedValue(result),
  };
}

describe("OutboxPublisherService", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  function setup(events = [outboxEvent()]) {
    const findQuery = createQuery(events);
    const updateQuery = createQuery({ modifiedCount: 1 });
    const outboxEventModel = {
      find: vi.fn().mockReturnValue(findQuery),
      updateOne: vi.fn().mockReturnValue(updateQuery),
    };
    const xAdd = vi.fn().mockResolvedValue("1710000000000-0");
    const redisService = {
      getClient: vi.fn().mockReturnValue({ xAdd }),
    };
    const service = new OutboxPublisherService(
      outboxEventModel as unknown as Model<OutboxEventDocument>,
      redisService as unknown as RedisService,
    );

    return { service, events, findQuery, updateQuery, outboxEventModel, xAdd };
  }

  it("publishes the expected stream fields and marks a pending event published", async () => {
    const { service, events, findQuery, updateQuery, outboxEventModel, xAdd } =
      setup();

    await expect(service.publishPending()).resolves.toBe(1);

    expect(outboxEventModel.find).toHaveBeenCalledWith({
      status: OutboxEventStatus.Pending,
    });
    expect(findQuery.sort).toHaveBeenCalledWith({ createdAt: 1 });
    expect(findQuery.limit).toHaveBeenCalledWith(10);
    expect(xAdd).toHaveBeenCalledWith("payments:events", "*", {
      eventId: "event-id-1",
      eventType: "payment.created",
      aggregateId: "payment-id-1",
      payload: JSON.stringify({ paymentId: "payment-id-1", amount: 1200 }),
    });
    expect(outboxEventModel.updateOne).toHaveBeenCalledWith(
      { _id: events[0]._id, status: OutboxEventStatus.Pending },
      {
        $set: {
          status: OutboxEventStatus.Published,
          publishedAt: expect.any(Date),
        },
      },
    );
    expect(updateQuery.exec).toHaveBeenCalledOnce();
  });

  it("leaves an event pending when Redis publishing fails", async () => {
    const { service, outboxEventModel, xAdd } = setup();
    const error = new Error("Redis unavailable");
    xAdd.mockRejectedValueOnce(error);
    const logError = vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(service.publishPending()).resolves.toBe(0);

    expect(outboxEventModel.updateOne).not.toHaveBeenCalled();
    expect(logError).toHaveBeenCalledWith(
      "Failed to publish outbox event:",
      "event-id-1",
      error,
    );
  });

  it("continues processing after one event fails", async () => {
    const events = [
      outboxEvent(),
      outboxEvent({ _id: "outbox-id-2", eventId: "event-id-2" }),
    ];
    const { service, outboxEventModel, xAdd } = setup(events);
    xAdd.mockRejectedValueOnce(new Error("Redis unavailable"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(service.publishPending()).resolves.toBe(1);

    expect(xAdd).toHaveBeenCalledTimes(2);
    expect(outboxEventModel.updateOne).toHaveBeenCalledTimes(1);
    expect(outboxEventModel.updateOne).toHaveBeenCalledWith(
      { _id: "outbox-id-2", status: OutboxEventStatus.Pending },
      expect.any(Object),
    );
  });

  it("counts only events changed by the conditional pending update", async () => {
    const { service, updateQuery } = setup();
    updateQuery.exec.mockResolvedValueOnce({ modifiedCount: 0 });

    await expect(service.publishPending()).resolves.toBe(0);

    expect(updateQuery.exec).toHaveBeenCalledOnce();
  });

  it("propagates a batch fetch failure", async () => {
    const { service, findQuery, xAdd } = setup();
    findQuery.exec.mockRejectedValueOnce(new Error("MongoDB unavailable"));

    await expect(service.publishPending()).rejects.toThrow(
      "MongoDB unavailable",
    );
    expect(xAdd).not.toHaveBeenCalled();
  });
});
