/**
 * Shared SendGrid mail sender for Yard Rota edge functions.
 * From address is always supplied by the caller (rota vs VMU must not share fallbacks).
 *
 * API key: callers pass `apiKey` explicitly. For VMU, prefer resolving via
 * `resolveVmuSendGridApiKey()` (VMU_SENDGRID_API_KEY, then SENDGRID_API_KEY).
 * Rota must keep using SENDGRID_API_KEY only.
 */

/** Shunters tug check: VMU_SENDGRID_API_KEY first, fallback SENDGRID_API_KEY. */
export function resolveVmuSendGridApiKey(): string {
  return (
    Deno.env.get("VMU_SENDGRID_API_KEY") ||
    Deno.env.get("SENDGRID_API_KEY") ||
    ""
  );
}

export type SendGridAttachment = {
  /** Raw base64 (no data: URI prefix). */
  content: string;
  filename: string;
  type: string;
  disposition?: "attachment" | "inline";
  /** Content-ID for inline images (without angle brackets). */
  contentId?: string;
};

export type SendViaSendGridOpts = {
  apiKey: string;
  from: { email: string; name?: string };
  to: string[];
  cc?: string[];
  subject: string;
  /** Plain-text body (always included for clients that prefer text). */
  content: string;
  /** Optional HTML body. When set, sent alongside plain text. */
  htmlContent?: string;
  contentType?: string;
  attachments?: SendGridAttachment[];
  /** Rota convenience: CSV text encoded as base64 attachment. */
  csvFilename?: string;
  csvData?: string;
  /** Rota convenience: already-base64 PDF. */
  pdfFilename?: string;
  pdfDataBase64?: string;
  /** When true, disable SendGrid click/open tracking (cleaner links). */
  disableTracking?: boolean;
};

function toBase64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export async function sendViaSendGrid(opts: SendViaSendGridOpts): Promise<void> {
  const attachments: SendGridAttachment[] = [...(opts.attachments || [])];

  if (opts.csvData && opts.csvFilename) {
    attachments.push({
      content: toBase64(opts.csvData),
      filename: opts.csvFilename,
      type: "text/csv",
      disposition: "attachment",
    });
  }

  if (opts.pdfDataBase64 && opts.pdfFilename) {
    attachments.push({
      content: opts.pdfDataBase64,
      filename: opts.pdfFilename,
      type: "application/pdf",
      disposition: "attachment",
    });
  }

  const personalization: {
    to: Array<{ email: string }>;
    cc?: Array<{ email: string }>;
  } = {
    to: opts.to.map((email) => ({ email })),
  };
  if (opts.cc && opts.cc.length > 0) {
    personalization.cc = opts.cc.map((email) => ({ email }));
  }

  const contentParts: Array<{ type: string; value: string }> = [{
    type: "text/plain",
    value: opts.content,
  }];
  if (opts.htmlContent) {
    contentParts.push({
      type: "text/html",
      value: opts.htmlContent,
    });
  } else if (opts.contentType && opts.contentType !== "text/plain") {
    contentParts[0] = {
      type: opts.contentType,
      value: opts.content,
    };
  }

  const res = await fetch("https://api.sendgrid.com/v3/mail/send", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${opts.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      personalizations: [personalization],
      from: opts.from.name
        ? { email: opts.from.email, name: opts.from.name }
        : { email: opts.from.email },
      subject: opts.subject,
      content: contentParts,
      ...(attachments.length > 0
        ? {
          attachments: attachments.map((a) => ({
            content: a.content,
            filename: a.filename,
            type: a.type,
            disposition: a.disposition || "attachment",
            ...(a.contentId ? { content_id: a.contentId } : {}),
          })),
        }
        : {}),
      ...(opts.disableTracking
        ? {
          tracking_settings: {
            click_tracking: { enable: false, enable_text: false },
            open_tracking: { enable: false },
          },
        }
        : {}),
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `SendGrid ${res.status}: ${errText.slice(0, 400) || res.statusText}`,
    );
  }
}
