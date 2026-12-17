import { Module } from "@nestjs/common";
import { MongooseModule } from "@nestjs/mongoose";
import { PaymentsController } from "./payments.controller.js";
import { PaymentsService } from "./payments.service.js";
import { PaymentEventProcessor } from "./payment-event-processor.service.js";
import { Payment, PaymentSchema } from "./schemas/payment.schema.js";
import {
  OutboxEvent,
  OutboxEventSchema,
} from "./schemas/outbox-event.schema.js";
import {
  ProcessedEvent,
  ProcessedEventSchema,
} from "./schemas/processed-event.schema.js";

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Payment.name, schema: PaymentSchema },
      { name: OutboxEvent.name, schema: OutboxEventSchema },
      { name: ProcessedEvent.name, schema: ProcessedEventSchema },
    ]),
  ],
  controllers: [PaymentsController],
  providers: [PaymentsService, PaymentEventProcessor],
  exports: [MongooseModule, PaymentsService, PaymentEventProcessor],
})
export class PaymentsModule {}
