import { randomUUID } from "node:crypto";
import { ConflictException } from "@nestjs/common";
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
} from "vitest";
import { PaymentsService } from "../../src/payments/payments.service.js";
import {
  Payment,
  PaymentDocument,
  PaymentSchema,
  PaymentStatus,
} from "../../src/payments/schemas/payment.schema.js";

const testDatabaseName = "redis_mastery_payments_integration_test";
const mongoUri =
  process.env.MONGODB_TEST_URI ??
  `mongodb://127.0.0.1:27017/${testDatabaseName}`;
const configuredDatabaseName = decodeURIComponent(
  new URL(mongoUri).pathname.replace(/^\/+/, ""),
);

if (configuredDatabaseName !== testDatabaseName) {
  throw new Error(
    `MONGODB_TEST_URI must target the isolated ${testDatabaseName} database; received ${configuredDatabaseName || "no database"}.`,
  );
}

describe("PaymentsService (MongoDB integration)", () => {
  let testingModule: TestingModule;
  let service: PaymentsService;
  let paymentModel: Model<PaymentDocument>;
  let clientIdempotencyKey: string;

  beforeAll(async () => {
    testingModule = await Test.createTestingModule({
      imports: [
        MongooseModule.forRoot(mongoUri),
        MongooseModule.forFeature([
          { name: Payment.name, schema: PaymentSchema },
        ]),
      ],
      providers: [PaymentsService],
    }).compile();

    service = testingModule.get(PaymentsService);
    paymentModel = testingModule.get<Model<PaymentDocument>>(
      getModelToken(Payment.name),
    );
    await paymentModel.init();
  });

  beforeEach(() => {
    clientIdempotencyKey = `integration-${randomUUID()}`;
  });

  afterEach(async () => {
    await paymentModel.deleteMany({});
  });

  afterAll(async () => {
    await testingModule.close();
  });

  it("persists a new payment with processing status", async () => {
    const payment = await service.createPayment(1200, clientIdempotencyKey);

    expect(payment.amount).toBe(1200);
    expect(payment.clientIdempotencyKey).toBe(clientIdempotencyKey);
    expect(payment.status).toBe(PaymentStatus.Processing);
    expect(payment.gatewayIdempotencyKey).toBeTruthy();
    expect(payment.requestHash).toMatch(/^[0-9a-f]{64}$/);
    await expect(
      paymentModel.countDocuments({ clientIdempotencyKey }),
    ).resolves.toBe(1);
  });

  it("replays the existing payment for the same key and amount", async () => {
    const firstPayment = await service.createPayment(
      1200,
      clientIdempotencyKey,
    );
    const replayedPayment = await service.createPayment(
      1200,
      clientIdempotencyKey,
    );

    expect(replayedPayment._id.toString()).toBe(firstPayment._id.toString());
    expect(replayedPayment.gatewayIdempotencyKey).toBe(
      firstPayment.gatewayIdempotencyKey,
    );
    await expect(
      paymentModel.countDocuments({ clientIdempotencyKey }),
    ).resolves.toBe(1);
  });

  it("creates exactly one document for concurrent requests with the same key and amount", async () => {
    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        service.createPayment(1200, clientIdempotencyKey),
      ),
    );

    const paymentIds = new Set(
      results.map((payment) => payment._id.toString()),
    );
    expect(paymentIds.size).toBe(1);
    await expect(
      paymentModel.countDocuments({ clientIdempotencyKey }),
    ).resolves.toBe(1);
  });

  it("returns HTTP 409 for a different amount and leaves one document", async () => {
    await service.createPayment(1200, clientIdempotencyKey);

    await expect(
      service.createPayment(1300, clientIdempotencyKey),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      paymentModel.countDocuments({ clientIdempotencyKey }),
    ).resolves.toBe(1);
  });
});
