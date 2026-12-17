import mongoose from "mongoose";
import { afterAll, describe, expect, it } from "vitest";
import {
  ProcessedEvent,
  ProcessedEventSchema,
} from "./processed-event.schema.js";

const ProcessedEventModel = mongoose.model(
  ProcessedEvent.name,
  ProcessedEventSchema,
);

afterAll(() => {
  delete mongoose.connection.models[ProcessedEvent.name];
});

describe("ProcessedEventSchema", () => {
  it("uses the processed_events collection and project timestamps", () => {
    expect(ProcessedEventSchema.get("collection")).toBe("processed_events");
    expect(ProcessedEventSchema.path("createdAt")).toBeDefined();
    expect(ProcessedEventSchema.path("updatedAt")).toBeDefined();
  });

  it("requires eventId and eventType and marks eventId as unique", async () => {
    const invalidEvent = new ProcessedEventModel({});

    await expect(invalidEvent.validate()).rejects.toMatchObject({
      errors: {
        eventId: expect.anything(),
        eventType: expect.anything(),
      },
    });
    expect(ProcessedEventSchema.path("eventId").options.unique).toBe(true);
  });

  it("defaults processedAt to the current date", async () => {
    const beforeCreation = new Date();
    const event = new ProcessedEventModel({
      eventId: "evt-processed-1",
      eventType: "payment.created",
    });
    const afterCreation = new Date();

    expect(event.processedAt).toBeInstanceOf(Date);
    expect(event.processedAt.getTime()).toBeGreaterThanOrEqual(
      beforeCreation.getTime(),
    );
    expect(event.processedAt.getTime()).toBeLessThanOrEqual(
      afterCreation.getTime(),
    );
    await expect(event.validate()).resolves.toBeUndefined();
  });
});
