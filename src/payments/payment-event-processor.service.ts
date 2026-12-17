import { Injectable } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { Model, Types } from "mongoose";
import {
  Payment,
  PaymentDocument,
  PaymentStatus,
} from "./schemas/payment.schema.js";
import {
  ProcessedEvent,
  ProcessedEventDocument,
} from "./schemas/processed-event.schema.js";

export type PaymentEventProcessingResult = "processed" | "duplicate";

interface PaymentCreatedEvent {
  eventId: string;
  eventType: "payment.created";
  aggregateId: string;
  payload: {
    paymentId: string;
    amount: number;
    status: PaymentStatus.Processing;
  };
}

@Injectable()
export class PaymentEventProcessor {
  constructor(
    @InjectModel(Payment.name)
    private readonly paymentModel: Model<PaymentDocument>,
    @InjectModel(ProcessedEvent.name)
    private readonly processedEventModel: Model<ProcessedEventDocument>,
  ) {}

  async process(event: unknown): Promise<PaymentEventProcessingResult> {
    const paymentEvent = validatePaymentCreatedEvent(event);
    const session = await this.paymentModel.db.startSession();

    try {
      const result = await session.withTransaction(async () => {
        const existingEvent = await this.processedEventModel
          .findOne({ eventId: paymentEvent.eventId })
          .session(session)
          .exec();

        if (existingEvent) {
          return "duplicate" as const;
        }

        const payment = await this.paymentModel
          .findById(paymentEvent.aggregateId)
          .session(session)
          .exec();

        if (!payment) {
          throw new Error(
            `Payment not found for event ${paymentEvent.eventId}.`,
          );
        }

        await this.processedEventModel.create(
          [
            {
              eventId: paymentEvent.eventId,
              eventType: paymentEvent.eventType,
            },
          ],
          { session },
        );

        return "processed" as const;
      });

      if (result !== "processed" && result !== "duplicate") {
        throw new Error("Payment event transaction completed without a result.");
      }

      return result;
    } catch (error) {
      if (!isDuplicateKeyError(error)) {
        throw error;
      }

      let existingEvent: ProcessedEventDocument | null;
      try {
        existingEvent = await this.processedEventModel
          .findOne({ eventId: paymentEvent.eventId })
          .exec();
      } catch {
        throw error;
      }

      if (existingEvent) {
        return "duplicate";
      }

      throw error;
    } finally {
      await session.endSession();
    }
  }
}

function validatePaymentCreatedEvent(event: unknown): PaymentCreatedEvent {
  if (!isRecord(event)) {
    throw new Error("Payment event must be an object.");
  }

  if (typeof event.eventId !== "string" || event.eventId.trim() === "") {
    throw new Error("Payment event eventId must be a non-empty string.");
  }

  if (event.eventType !== "payment.created") {
    throw new Error("Unsupported payment event type.");
  }

  if (
    typeof event.aggregateId !== "string" ||
    !Types.ObjectId.isValid(event.aggregateId)
  ) {
    throw new Error("Payment event aggregateId must be a valid payment ID.");
  }

  if (
    !isRecord(event.payload) ||
    typeof event.payload.paymentId !== "string" ||
    event.payload.paymentId !== event.aggregateId ||
    typeof event.payload.amount !== "number" ||
    !Number.isFinite(event.payload.amount) ||
    event.payload.amount < 0 ||
    event.payload.status !== PaymentStatus.Processing
  ) {
    throw new Error("Payment event payload is invalid.");
  }

  return event as unknown as PaymentCreatedEvent;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isDuplicateKeyError(error: unknown): error is { code: 11000 } {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === 11000
  );
}
