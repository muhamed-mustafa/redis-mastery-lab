import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { HydratedDocument } from "mongoose";

export enum OutboxEventStatus {
  Pending = "pending",
  Published = "published",
}

export type OutboxEventDocument = HydratedDocument<OutboxEvent>;

@Schema({ timestamps: true, collection: "outbox_events" })
export class OutboxEvent {
  @Prop({ required: true, unique: true })
  eventId!: string;

  @Prop({ required: true })
  eventType!: string;

  @Prop({ required: true })
  aggregateId!: string;

  @Prop({ type: Object, required: true })
  payload!: Record<string, unknown>;

  @Prop({
    type: String,
    required: true,
    enum: Object.values(OutboxEventStatus),
    default: OutboxEventStatus.Pending,
  })
  status!: OutboxEventStatus;

  @Prop()
  publishedAt?: Date;
}

export const OutboxEventSchema = SchemaFactory.createForClass(OutboxEvent);
