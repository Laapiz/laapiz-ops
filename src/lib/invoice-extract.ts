import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";

export const InvoiceSchema = z.object({
  supplier_name: z.string(),
  invoice_number: z.string(),
  invoice_date: z.string().describe("YYYY-MM-DD, or empty if not shown"),
  currency: z.string().describe("ISO code, e.g. GBP"),
  subtotal: z.number().nullable(),
  vat: z.number().nullable(),
  shipping: z.number().nullable().describe("Delivery or carriage charge, net of VAT"),
  total: z.number().nullable(),
  lines: z.array(
    z.object({
      description: z.string(),
      supplier_code: z.string().describe("Supplier's own product code, or empty"),
      barcode: z.string().describe("EAN/UPC barcode digits, or empty"),
      qty: z.number().describe("Number of single sellable units received. If the line is in cases, multiply by units per case."),
      unit_cost: z.number().describe("Net cost per single unit, before VAT, after any line discount"),
    }),
  ),
});
export type ExtractedInvoice = z.infer<typeof InvoiceSchema>;

const PROMPT = `This is a supplier invoice for a UK wholesale business restocking its inventory.
Extract the header details and every product line.
- Skip lines that are not products (delivery, carriage, discounts, deposits); put delivery in "shipping".
- Quantities must be single units. If a line says e.g. "2 cases x 12", qty is 24 and unit_cost is the per-unit price.
- Prices are net of VAT.
- Copy codes and barcodes exactly; leave them empty rather than guessing.`;

export async function extractInvoice(file: Buffer, mediaType: string): Promise<ExtractedInvoice> {
  const client = new Anthropic();
  const data = file.toString("base64");
  const source: Anthropic.Beta.BetaContentBlockParam =
    mediaType === "application/pdf"
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data } }
      : {
          type: "image",
          source: { type: "base64", media_type: mediaType as "image/jpeg" | "image/png" | "image/webp" | "image/gif", data },
        };

  const response = await client.beta.messages.parse({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort: "medium", format: betaZodOutputFormat(InvoiceSchema) },
    messages: [{ role: "user", content: [source, { type: "text", text: PROMPT }] }],
  });

  if (response.stop_reason === "refusal") throw new Error("The invoice couldn't be read. Enter the lines by hand.");
  if (!response.parsed_output) throw new Error("The invoice couldn't be read cleanly. Enter the lines by hand.");
  return response.parsed_output;
}
