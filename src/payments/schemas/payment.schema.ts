import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { HydratedDocument } from "mongoose";

export enum PaymentStatus {
  Processing = "processing",
  Succeeded = "succeeded",
  Failed = "failed",
}

export type PaymentDocument = HydratedDocument<Payment>;

@Schema({ timestamps: true, collection: "payments" })
export class Payment {
  @Prop({ required: true, min: 0 })
  amount!: number;

  @Prop({
    type: String,
    required: true,
    enum: Object.values(PaymentStatus),
    default: PaymentStatus.Processing,
  })
  status!: PaymentStatus;

  @Prop({ required: true })
  clientIdempotencyKey!: string;

  @Prop({ required: true })
  gatewayIdempotencyKey!: string;

  @Prop({ required: true })
  requestHash!: string;

  @Prop()
  gatewayTransactionId?: string;
}

export const PaymentSchema = SchemaFactory.createForClass(Payment);

// No payment userId exists yet, so client keys are unique across the collection.
PaymentSchema.index({ clientIdempotencyKey: 1 }, { unique: true });
