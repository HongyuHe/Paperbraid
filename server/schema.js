import { z } from "zod";
import { MAX_ANNOTATION_PARTS } from "../shared/annotations.js";
import { MAX_RESPONSE_SELECTIONS, MAX_RESPONSE_QUOTE, MAX_RESPONSE_COMMENT, RESPONSE_COORDINATES } from "../shared/response-selections.js";

export const colors = ["yellow", "green", "blue", "red", "pink", "purple"];
export const colorSchema = z.union([
  z.enum(colors),
  z.string().regex(/^#[\da-f]{6}$/i),
]);
export const providerSchema = z.enum(["manual", "codex", "claude"]);
export const rectSchema = z
  .object({
    x: z.number().min(0).max(1),
    y: z.number().min(0).max(1),
    width: z.number().positive().max(1),
    height: z.number().positive().max(1),
  })
  .refine(
    (r) => r.x + r.width <= 1.001 && r.y + r.height <= 1.001,
    "Rectangle is outside the page",
  );
export const anchorSchema = z.object({
  page: z.number().int().positive(),
  description: z.string().max(1500).optional(),
  rects: z.array(rectSchema).min(1).max(500),
  quote: z
    .object({
      exact: z.string().max(30000),
      prefix: z.string().max(400).default(""),
      suffix: z.string().max(400).default(""),
    })
    .default({ exact: "", prefix: "", suffix: "" }),
});
export const selectionSchema = z.object({
  kind: z.enum(["text", "region"]),
  anchor: anchorSchema,
});
export const annotationSchema = z
  .object({
    kind: z.enum(["text", "region"]).optional(),
    anchor: anchorSchema.optional(),
    parts: z.array(selectionSchema).min(1).max(MAX_ANNOTATION_PARTS).optional(),
    color: colorSchema.default("yellow"),
    note: z.string().max(30000).default(""),
    submit: z.boolean().default(false),
    provider: providerSchema.default("manual"),
    model: z.string().max(150).optional(),
  })
  .refine(
    (value) => value.parts || (value.kind && value.anchor),
    "Select text or a region first.",
  );
export const outlineSchema = z
  .array(
    z.object({
      title: z.string().trim().min(1).max(250),
      page: z.number().int().positive(),
      y: z.number().min(0).max(1).default(0),
      level: z.number().int().min(1).max(6).default(1),
      source: z.string().default("manual"),
      x: z.number().min(0).max(1).optional(),
      order: z.number().int().nonnegative().optional(),
    }),
  )
  .max(1000);
export const responseSelectionSchema = z.object({
  id: z.string().uuid(),
  threadId: z.string().uuid(),
  messageId: z.string().uuid(),
  sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
  coordinateSpace: z.literal(RESPONSE_COORDINATES).default(RESPONSE_COORDINATES),
  start: z.number().int().min(0).max(2000000),
  end: z.number().int().positive().max(2000000),
  text: z.string().min(1).max(MAX_RESPONSE_QUOTE).refine((text) => Boolean(text.trim()), "Select some text."),
  comment: z.string().trim().max(MAX_RESPONSE_COMMENT).default(""),
}).refine((selection) => selection.end > selection.start, "Invalid response selection range.");
export const savedResponseSelectionSchema = responseSelectionSchema.safeExtend({
  provider: providerSchema,
  contextBefore: z.string().max(800),
  contextAfter: z.string().max(800),
});
export const messageSchema = z.object({
  text: z.string().trim().max(50000).default(""),
  provider: providerSchema.default("manual"),
  model: z.string().max(150).optional(),
  expectedThreadId: z.string().uuid().optional(),
  responseSelections: z.array(responseSelectionSchema).max(MAX_RESPONSE_SELECTIONS).default([]),
}).refine((input) => Boolean(input.text || input.responseSelections.some((selection) => selection.comment)), "Enter a question or comment before asking the agent.");

export class AppError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
