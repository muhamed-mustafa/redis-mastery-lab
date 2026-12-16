import mongoose from "mongoose";
import { afterAll, describe, expect, it } from "vitest";
import {
  OutboxEvent,
  OutboxEventSchema,
  OutboxEventStatus,
} from "./outbox-event.schema.js";

const OutboxEventModel = mongoose.model(OutboxEvent.name, OutboxEventSchema);

afterAll(async () => {
  delete mongoose.connection.models[OutboxEvent.name];
});

describe("OutboxEventSchema", () => {
  it("uses the outbox_events collection and timestamps", () => {
    expect(OutboxEventSchema.get("collection")).toBe("outbox_events");
    expect(OutboxEventSchema.path("createdAt")).toBeDefined();
    expect(OutboxEventSchema.path("updatedAt")).toBeDefined();
  });

  it("requires event fields and applies pending as the status default", async () => {
    const event = new OutboxEventModel({
      eventId: "evt-1",
      eventType: "payment.created",
      aggregateId: "payment-1",
      payload: { amount: 500 },
    });

    expect(event.status).toBe(OutboxEventStatus.Pending);
    await expect(event.validate()).resolves.toBeUndefined();

    const invalidEvent = new OutboxEventModel({});
    await expect(invalidEvent.validate()).rejects.toMatchObject({
      errors: {
        eventId: expect.anything(),
        eventType: expect.anything(),
        aggregateId: expect.anything(),
        payload: expect.anything(),
      },
    });
  });

  it("restricts status values and marks eventId as unique", async () => {
    const invalidEvent = new OutboxEventModel({
      eventId: "evt-2",
      eventType: "payment.created",
      aggregateId: "payment-1",
      payload: {},
      status: "unknown",
    });

    await expect(invalidEvent.validate()).rejects.toMatchObject({
      errors: { status: expect.anything() },
    });
    expect(OutboxEventSchema.path("eventId").options.unique).toBe(true);
  });
});
