import { randomUUID } from "node:crypto";
import { Test, TestingModule } from "@nestjs/testing";
import { getModelToken, MongooseModule } from "@nestjs/mongoose";
import { Model, Types } from "mongoose";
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
import { PaymentEventProcessor } from "../../src/payments/payment-event-processor.service.js";
import {
  Payment,
  PaymentDocument,
  PaymentSchema,
  PaymentStatus,
} from "../../src/payments/schemas/payment.schema.js";
import {
  ProcessedEvent,
  ProcessedEventDocument,
  ProcessedEventSchema,
} from "../../src/payments/schemas/processed-event.schema.js";

const testDatabaseName =
  "redis_mastery_payment_event_processor_integration_test";
const mongoUri =
  process.env.MONGODB_TEST_URI ??
  `mongodb://127.0.0.1:27017/${testDatabaseName}`;
const configuredDatabaseName = decodeURIComponent(
  new URL(mongoUri).pathname.replace(/^\/+/, ""),
);

if (
  ![
    "redis_mastery_payments_integration_test",
    "redis_mastery_outbox_publisher_integration_test",
    testDatabaseName,
  ].includes(configuredDatabaseName)
) {
  throw new Error(
    `MONGODB_TEST_URI must target an isolated integration test database; received ${configuredDatabaseName || "no database"}.`,
  );
}

describe("PaymentEventProcessor (MongoDB integration)", () => {
  let testingModule: TestingModule;
  let processor: PaymentEventProcessor;
  let paymentModel: Model<PaymentDocument>;
  let processedEventModel: Model<ProcessedEventDocument>;
  let eventIds: string[];
  let paymentIds: string[];

  beforeAll(async () => {
    testingModule = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(mongoUri, { dbName: testDatabaseName }),
        MongooseModule.forFeature([
          { name: Payment.name, schema: PaymentSchema },
          { name: ProcessedEvent.name, schema: ProcessedEventSchema },
        ]),
      ],
      providers: [PaymentEventProcessor],
    }).compile();

    processor = testingModule.get(PaymentEventProcessor);
    paymentModel = testingModule.get<Model<PaymentDocument>>(
      getModelToken(Payment.name),
    );
    processedEventModel = testingModule.get<Model<ProcessedEventDocument>>(
      getModelToken(ProcessedEvent.name),
    );

    await Promise.all([paymentModel.init(), processedEventModel.init()]);

    const hello = await paymentModel.db.db?.admin().command({ hello: 1 });
    if (!hello?.setName) {
      throw new Error(
        "Payment event processor integration tests require a MongoDB replica set.",
      );
    }
  });

  beforeEach(() => {
    eventIds = [];
    paymentIds = [];
  });

  afterEach(async () => {
    vi.restoreAllMocks();

    await Promise.all([
      processedEventModel.deleteMany({ eventId: { $in: eventIds } }),
      paymentModel.deleteMany({ _id: { $in: paymentIds } }),
    ]);
  });

  afterAll(async () => {
    if (testingModule) {
      await paymentModel.db.dropDatabase();
      await testingModule.close();
    }
  });

  it("processes a payment.created event once without changing Payment", async () => {
    const { payment, event } = await createPaymentEvent();

    await expect(processor.process(event)).resolves.toBe("processed");

    const processedEvent = await processedEventModel
      .findOne({ eventId: event.eventId })
      .exec();
    expect(processedEvent).toMatchObject({
      eventId: event.eventId,
      eventType: "payment.created",
    });
    expect(processedEvent?.processedAt).toBeInstanceOf(Date);

    const storedPayment = await paymentModel.findById(payment._id).exec();
    expect(storedPayment?.status).toBe(PaymentStatus.Processing);
  });

  it("returns duplicate for a repeated event", async () => {
    const { event } = await createPaymentEvent();

    await expect(processor.process(event)).resolves.toBe("processed");
    await expect(processor.process(event)).resolves.toBe("duplicate");
    await expect(
      processedEventModel.countDocuments({ eventId: event.eventId }),
    ).resolves.toBe(1);
  });

  it("does not record an event when its Payment is missing", async () => {
    const eventId = trackEventId();
    const paymentId = new Types.ObjectId().toString();
    const event = paymentCreatedEvent(eventId, paymentId);

    await expect(processor.process(event)).rejects.toThrow("Payment not found");
    await expect(
      processedEventModel.countDocuments({ eventId }),
    ).resolves.toBe(0);
  });

  it("rejects unsupported event types without recording them", async () => {
    const { event } = await createPaymentEvent();

    await expect(
      processor.process({ ...event, eventType: "payment.updated" }),
    ).rejects.toThrow("Unsupported payment event type");
    await expect(
      processedEventModel.countDocuments({ eventId: event.eventId }),
    ).resolves.toBe(0);
  });

  it("handles concurrent duplicate processing with one marker", async () => {
    const { event } = await createPaymentEvent();

    const results = await Promise.all([
      processor.process(event),
      processor.process(event),
    ]);

    expect(results.filter((result) => result === "processed")).toHaveLength(1);
    expect(results.filter((result) => result === "duplicate")).toHaveLength(1);
    await expect(
      processedEventModel.countDocuments({ eventId: event.eventId }),
    ).resolves.toBe(1);
  });

  it("aborts the transaction when ProcessedEvent creation fails", async () => {
    const { payment, event } = await createPaymentEvent();
    vi.spyOn(processedEventModel, "create").mockRejectedValueOnce(
      new Error("processed event insert failed"),
    );

    await expect(processor.process(event)).rejects.toThrow(
      "processed event insert failed",
    );

    await expect(
      processedEventModel.countDocuments({ eventId: event.eventId }),
    ).resolves.toBe(0);
    const storedPayment = await paymentModel.findById(payment._id).exec();
    expect(storedPayment?.status).toBe(PaymentStatus.Processing);
  });

  async function createPaymentEvent() {
    const payment = await paymentModel.create({
      amount: 1200,
      status: PaymentStatus.Processing,
      clientIdempotencyKey: `integration-${randomUUID()}`,
      gatewayIdempotencyKey: randomUUID(),
      requestHash: randomUUID(),
    });
    const paymentId = payment._id.toString();
    paymentIds.push(payment._id);
    const event = paymentCreatedEvent(trackEventId(), paymentId);

    return { payment, event };
  }

  function trackEventId(): string {
    const eventId = `payment-event-integration-${randomUUID()}`;
    eventIds.push(eventId);
    return eventId;
  }

  function paymentCreatedEvent(eventId: string, aggregateId: string) {
    return {
      eventId,
      eventType: "payment.created",
      aggregateId,
      payload: {
        paymentId: aggregateId,
        amount: 1200,
        status: PaymentStatus.Processing,
      },
    };
  }
});
