import { randomUUID } from "node:crypto";
import { Test, TestingModule } from "@nestjs/testing";
import { getModelToken, MongooseModule } from "@nestjs/mongoose";
import { Model } from "mongoose";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { OutboxPublisherService } from "../../src/streams/outbox-publisher.service.js";
import { RedisModule } from "../../src/redis/redis.module.js";
import { RedisService } from "../../src/redis/redis.service.js";
import {
  OutboxEvent,
  OutboxEventDocument,
  OutboxEventSchema,
  OutboxEventStatus,
} from "../../src/payments/schemas/outbox-event.schema.js";

const testDatabaseName = "redis_mastery_outbox_publisher_integration_test";
const mongoUri =
  process.env.MONGODB_TEST_URI ??
  `mongodb://127.0.0.1:27017/${testDatabaseName}`;
const configuredDatabaseName = decodeURIComponent(
  new URL(mongoUri).pathname.replace(/^\/+/, ""),
);
const streamName = "payments:events";

if (
  ![
    "redis_mastery_payments_integration_test",
    testDatabaseName,
  ].includes(configuredDatabaseName)
) {
  throw new Error(
    `MONGODB_TEST_URI must target an isolated integration test database; received ${configuredDatabaseName || "no database"}.`,
  );
}

describe("OutboxPublisherService (MongoDB and Redis integration)", () => {
  let testingModule: TestingModule;
  let service: OutboxPublisherService;
  let outboxEventModel: Model<OutboxEventDocument>;
  let redisService: RedisService;
  let eventIds: string[];

  beforeAll(async () => {
    testingModule = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(mongoUri, { dbName: testDatabaseName }),
        MongooseModule.forFeature([
          { name: OutboxEvent.name, schema: OutboxEventSchema },
        ]),
        RedisModule,
      ],
      providers: [OutboxPublisherService],
    }).compile();

    await testingModule.init();

    service = testingModule.get(OutboxPublisherService);
    outboxEventModel = testingModule.get<Model<OutboxEventDocument>>(
      getModelToken(OutboxEvent.name),
    );
    redisService = testingModule.get(RedisService);

    await outboxEventModel.init();

    const hello = await outboxEventModel.db.db?.admin().command({ hello: 1 });
    if (!hello?.setName) {
      throw new Error(
        "Outbox publisher integration tests require a MongoDB replica set.",
      );
    }
  });

  beforeEach(() => {
    eventIds = [];
  });

  afterEach(async () => {
    vi.restoreAllMocks();

    const client = redisService.getClient();
    const entries = await client.xRange(streamName, "-", "+");
    const createdEntries = entries.filter((entry) =>
      eventIds.includes(entry.message.eventId),
    );

    if (createdEntries.length > 0) {
      await client.xDel(
        streamName,
        createdEntries.map((entry) => entry.id),
      );
    }

    if (eventIds.length > 0) {
      await outboxEventModel.deleteMany({ eventId: { $in: eventIds } });
    }
  });

  afterAll(async () => {
    if (testingModule) {
      await outboxEventModel.db.dropDatabase();
      await testingModule.close();
    }
  });

  it("publishes an event to Redis and marks it published in MongoDB", async () => {
    const event = await createPendingEvent();

    await expect(service.publishPending()).resolves.toBe(1);

    const entries = await entriesForEvent(event.eventId);
    expect(entries).toHaveLength(1);
    expect(entries[0].message).toMatchObject({
      eventId: event.eventId,
      eventType: event.eventType,
      aggregateId: event.aggregateId,
      payload: JSON.stringify(event.payload),
    });

    const storedEvent = await outboxEventModel.findById(event._id).exec();
    expect(storedEvent?.status).toBe(OutboxEventStatus.Published);
    expect(storedEvent?.publishedAt).toBeInstanceOf(Date);
  });

  it("returns zero when there are no pending events", async () => {
    await expect(service.publishPending()).resolves.toBe(0);
  });

  it("leaves the event pending when Redis publishing fails", async () => {
    const event = await createPendingEvent();
    vi.spyOn(redisService.getClient(), "xAdd").mockRejectedValueOnce(
      new Error("Redis publish failed"),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(service.publishPending()).resolves.toBe(0);

    const storedEvent = await outboxEventModel.findById(event._id).exec();
    expect(storedEvent?.status).toBe(OutboxEventStatus.Pending);
    expect(await entriesForEvent(event.eventId)).toHaveLength(0);
  });

  it("retries after MongoDB status failure and demonstrates at-least-once delivery", async () => {
    const event = await createPendingEvent();
    vi.spyOn(outboxEventModel, "updateOne").mockRejectedValueOnce(
      new Error("MongoDB status update failed"),
    );
    vi.spyOn(console, "error").mockImplementation(() => {});

    await expect(service.publishPending()).resolves.toBe(0);

    let storedEvent = await outboxEventModel.findById(event._id).exec();
    expect(storedEvent?.status).toBe(OutboxEventStatus.Pending);
    expect(await entriesForEvent(event.eventId)).toHaveLength(1);

    await expect(service.publishPending()).resolves.toBe(1);

    storedEvent = await outboxEventModel.findById(event._id).exec();
    expect(storedEvent?.status).toBe(OutboxEventStatus.Published);
    expect(storedEvent?.publishedAt).toBeInstanceOf(Date);
    const entries = await entriesForEvent(event.eventId);
    expect(entries).toHaveLength(2);
    expect(entries.map((entry) => entry.message.eventId)).toEqual([
      event.eventId,
      event.eventId,
    ]);
  });

  async function createPendingEvent(): Promise<OutboxEventDocument> {
    const eventId = `outbox-integration-${randomUUID()}`;
    eventIds.push(eventId);

    return outboxEventModel.create({
      eventId,
      eventType: "payment.created",
      aggregateId: `payment-${randomUUID()}`,
      payload: { paymentId: "integration-payment", amount: 1200 },
      status: OutboxEventStatus.Pending,
    });
  }

  async function entriesForEvent(
    eventId: string,
  ): Promise<Array<{ id: string; message: Record<string, string> }>> {
    const entries = await redisService.getClient().xRange(streamName, "-", "+");
    return entries.filter((entry) => entry.message.eventId === eventId);
  }
});
