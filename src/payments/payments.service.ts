import { createHash, randomUUID } from "node:crypto";
import { ConflictException, Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { Model } from "mongoose";
import {
  Payment,
  PaymentDocument,
  PaymentStatus,
} from "./schemas/payment.schema.js";

@Injectable()
export class PaymentsService {
  constructor(
    @InjectModel(Payment.name)
    private readonly paymentModel: Model<PaymentDocument>,
  ) {}

  async createPayment(
    amount: number,
    clientIdempotencyKey: string,
  ): Promise<PaymentDocument> {
    const requestHash = createHash("sha256")
      .update(JSON.stringify({ amount }))
      .digest("hex");

    const existingPayment =
      await this.findByClientIdempotencyKey(clientIdempotencyKey);

    if (existingPayment) {
      return this.returnIfRequestMatches(existingPayment, requestHash);
    }

    try {
      return await this.paymentModel.create({
        amount,
        status: PaymentStatus.Processing,
        clientIdempotencyKey,
        gatewayIdempotencyKey: randomUUID(),
        requestHash,
      });
    } catch (error) {
      if (!isDuplicateKeyError(error)) {
        throw error;
      }

      const paymentAfterConflict =
        await this.findByClientIdempotencyKey(clientIdempotencyKey);

      if (!paymentAfterConflict) {
        throw error;
      }

      return this.returnIfRequestMatches(paymentAfterConflict, requestHash);
    }
  }

  private findByClientIdempotencyKey(
    clientIdempotencyKey: string,
  ): Promise<PaymentDocument | null> {
    return this.paymentModel.findOne({ clientIdempotencyKey }).exec();
  }

  private returnIfRequestMatches(
    payment: PaymentDocument,
    requestHash: string,
  ): PaymentDocument {
    if (payment.requestHash !== requestHash) {
      throw new ConflictException(
        "Idempotency key was already used with a different request.",
      );
    }

    return payment;
  }
}

function isDuplicateKeyError(error: unknown): error is { code: 11000 } {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000
  );
}
