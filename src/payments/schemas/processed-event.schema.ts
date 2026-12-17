import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import { HydratedDocument } from "mongoose";

export type ProcessedEventDocument = HydratedDocument<ProcessedEvent>;

@Schema({ timestamps: true, collection: "processed_events" })
export class ProcessedEvent {
  @Prop({ required: true, unique: true })
  eventId!: string;

  @Prop({ required: true })
  eventType!: string;

  @Prop({ type: Date, required: true, default: Date.now })
  processedAt!: Date;
}

export const ProcessedEventSchema =
  SchemaFactory.createForClass(ProcessedEvent);
