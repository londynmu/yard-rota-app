// Service role / cron: twice-daily VMU defect digest emails (Europe/London).
// Body: { "slot": "morning" | "evening" }
// Reuses shared SendGrid. From MUST be VMU_DEFECT_EMAIL_FROM (@shunters.net) — never EMAIL_FROM/bookings.
// Empty window → skip (no email). No per-INSERT alerts.
import { serve } from "https://deno.land/std@0.177.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";
import { corsHeaders } from "../_shared/cors.ts";
import { requireAdminOrCron } from "../_shared/requireAdminOrCron.ts";
import {
  parseAgencyEmails,
  parseEmailFromAddress,
} from "../_shared/parseAgencyEmails.ts";
import {
  resolveVmuSendGridApiKey,
  sendViaSendGrid,
  type SendGridAttachment,
} from "../_shared/sendgrid.ts";

type DigestSlot = "morning" | "evening";

type RequestBody = {
  slot?: string;
  /** Manual test helper: widen the query window backward by N days (1–30). */
  lookbackDays?: number;
};

type DefectRow = {
  damageId: string;
  tugLabel: string;
  registration: string | null;
  vin: string | null;
  itemLabel: string;
  description: string;
  reportedBy: string;
  locationName: string | null;
  source: string | null;
  repairStatus: string | null;
  createdAt: string | null;
  imageUrls: string[];
};

const VMU_DIGEST_TITLE = "Shunters tug check report";
const PRECHECK_IMAGES_BUCKET = "precheck-images";
const MAX_PHOTO_INLINE = 12;
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;

function json(status: number, payload: Record<string, unknown>) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function isValidVmuFromEmail(email: string): boolean {
  const raw = String(email || "").trim().toLowerCase();
  return raw.includes("@") && raw.endsWith("@shunters.net");
}

function getLondonParts(date = new Date()) {
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/London",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(date).filter((p) => p.type !== "literal").map((p) => [p.type, p.value]),
  );
  const y = Number(parts.year);
  const m = Number(parts.month);
  const d = Number(parts.day);
  const h = Number(parts.hour);
  const min = Number(parts.minute);
  const s = Number(parts.second);
  const ymd = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return { y, m, d, h, min, s, ymd };
}

function londonWallToUtc(ymd: string, hms = "00:00:00"): Date {
  const [y, m, d] = ymd.split("-").map(Number);
  const [hh, mm, ss] = hms.split(":").map((n) => Number(n) || 0);
  let utcMs = Date.UTC(y, m - 1, d, hh, mm, ss);
  for (let i = 0; i < 4; i++) {
    const parts = getLondonParts(new Date(utcMs));
    const asIf = Date.UTC(parts.y, parts.m - 1, parts.d, parts.h, parts.min, parts.s);
    const wanted = Date.UTC(y, m - 1, d, hh, mm, ss);
    utcMs += wanted - asIf;
  }
  return new Date(utcMs);
}

function addCalendarDaysYmd(ymd: string, deltaDays: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const utc = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${utc.getUTCFullYear()}-${String(utc.getUTCMonth() + 1).padStart(2, "0")}-${String(utc.getUTCDate()).padStart(2, "0")}`;
}

function getVmuDigestWindow(slot: DigestSlot, now = new Date()) {
  const { ymd } = getLondonParts(now);
  if (slot === "morning") {
    const yesterday = addCalendarDaysYmd(ymd, -1);
    return {
      slot,
      londonDate: ymd,
      windowStart: londonWallToUtc(yesterday, "22:00:00"),
      windowEnd: londonWallToUtc(ymd, "10:00:00"),
      idempotencyKey: `digest:morning:${ymd}`,
      label: "morning 10:00",
    };
  }
  return {
    slot,
    londonDate: ymd,
    windowStart: londonWallToUtc(ymd, "10:00:00"),
    windowEnd: londonWallToUtc(ymd, "22:00:00"),
    idempotencyKey: `digest:evening:${ymd}`,
    label: "evening 22:00",
  };
}

/** Digests include only brand-new defects still `open` (DB statuses also include reported, awaiting_parts, in_progress, acknowledged, resolved). */
function isDigestEligibleRepairStatus(repairStatus: string | null | undefined): boolean {
  return String(repairStatus || "").trim().toLowerCase() === "open";
}

function digestStatusRank(repairStatus: string | null | undefined): number {
  const key = String(repairStatus || "open").toLowerCase();
  if (key === "open") return 0;
  if (key === "acknowledged") return 1;
  if (key === "in_progress" || key === "in-progress") return 2;
  if (key === "resolved" || key === "closed") return 9;
  return 5;
}

function sortDefectsForDigest(defects: DefectRow[]): DefectRow[] {
  return defects
    .filter((d) => isDigestEligibleRepairStatus(d.repairStatus))
    .sort((a, b) => {
      const rank = digestStatusRank(a.repairStatus) - digestStatusRank(b.repairStatus);
      if (rank !== 0) return rank;
      return new Date(a.createdAt || 0).getTime() - new Date(b.createdAt || 0).getTime();
    });
}

function formatLondon(date: Date | string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date instanceof Date ? date : new Date(date));
  } catch {
    return String(date);
  }
}

function formatLondonDate(date: Date | string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London",
      day: "numeric",
      month: "short",
      year: "numeric",
    }).format(date instanceof Date ? date : new Date(date));
  } catch {
    return String(date);
  }
}

/** Full month name for email subject, e.g. "28 November 2026". */
function formatLondonDateLong(date: Date | string): string {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: "Europe/London",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(date instanceof Date ? date : new Date(date));
  } catch {
    return String(date);
  }
}

function escapeHtml(value: string): string {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function resolveTugIdentity(tug: {
  tugNumber?: string | number | null;
  displayName?: string | null;
}) {
  const tugNumber = tug.tugNumber != null ? String(tug.tugNumber).trim() : "";
  const displayName = tug.displayName != null ? String(tug.displayName).trim() : "";
  return {
    tugLabel: displayName || (tugNumber ? `Tug ${tugNumber}` : "Unknown tug"),
    registration: displayName || null,
    vin: tugNumber || null,
  };
}

function buildDigestSubject(windowEnd: Date): string {
  return `${VMU_DIGEST_TITLE} — ${formatLondonDateLong(windowEnd)}`;
}

function buildDigestBody(
  defects: DefectRow[],
  meta: {
    windowStart: Date;
    windowEnd: Date;
    siteUrl?: string;
    vmuUrl: string;
    photoCountByIndex: Map<number, number>;
  },
): string {
  const list = sortDefectsForDigest(defects);
  const reportDate = formatLondonDate(meta.windowEnd);

  const lines = [
    VMU_DIGEST_TITLE,
    "",
    "Hello, here is your Shunters tug check report.",
    `On ${reportDate} the following issues were found.`,
    "",
  ];

  list.forEach((d, index) => {
    const reportedBy = d.reportedBy.trim() || "Unknown";
    const when = d.createdAt ? formatLondon(d.createdAt) : "unknown time";
    const description = d.description.trim() || "(no description)";
    const registration = d.registration || "—";
    const vin = d.vin || "—";
    const photoCount = meta.photoCountByIndex.get(index) || 0;

    lines.push(`${registration}  |  VIN ${vin}`);
    lines.push(`Found by: ${reportedBy}`);
    lines.push(when);
    lines.push(description);
    if (photoCount > 0) {
      lines.push(
        photoCount === 1
          ? "(photo in email — tap to open)"
          : `(${photoCount} photos in email — tap to open)`,
      );
    }
    lines.push("");
  });

  lines.push(`Open in application: ${meta.vmuUrl}`);
  lines.push("");
  lines.push(
    "— Automatic Yard Rota alert. This inbox is not monitored — please do not reply.",
  );
  return lines.join("\n");
}

function buildDigestHtml(
  defects: DefectRow[],
  meta: {
    windowStart: Date;
    windowEnd: Date;
    siteUrl?: string;
    vmuUrl: string;
    photoCidsByIndex: Map<number, string[]>;
    photoFullUrlsByIndex: Map<number, string[]>;
  },
): string {
  const list = sortDefectsForDigest(defects);
  const reportDate = escapeHtml(formatLondonDate(meta.windowEnd));
  const siteUrlRaw = String(meta.siteUrl || "https://shunters.net").replace(/\/$/, "");
  const vmuUrl = escapeHtml(meta.vmuUrl || `${siteUrlRaw}/vmu`);
  const appIconUrl = escapeHtml(`${siteUrlRaw}/android-chrome-512x512.png`);

  const blocks = list.map((d, index) => {
    const reportedBy = escapeHtml(d.reportedBy.trim() || "Unknown");
    const when = escapeHtml(d.createdAt ? formatLondon(d.createdAt) : "unknown time");
    const registration = escapeHtml(d.registration || "—");
    const vin = escapeHtml(d.vin || "—");
    const description = escapeHtml(d.description.trim() || "(no description)");
    const cids = meta.photoCidsByIndex.get(index) || [];
    const fullUrls = meta.photoFullUrlsByIndex.get(index) || [];
    const photosHtml = cids.map((cid, photoIndex) => {
      const fullUrl = fullUrls[photoIndex] || "";
      const img =
        `<img src="cid:${escapeHtml(cid)}" alt="" width="72" height="54" style="display:block;width:72px;height:54px;object-fit:cover;border-radius:6px;border:1px solid #d4d4d4;" />`;
      if (!fullUrl) return img;
      return `<a href="${escapeHtml(fullUrl)}" target="_blank" rel="noopener noreferrer" style="display:inline-block;text-decoration:none;">${img}</a>`;
    }).join('<span style="display:inline-block;width:6px;"></span>');

    return `
      <tr>
        <td style="padding:0 0 12px 0;">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;background:#f5f5f5;border:1px solid #e5e5e5;border-radius:8px;">
            <tr>
              <td style="padding:12px 14px;text-align:left;">
                <p style="margin:0 0 6px;font-size:15px;line-height:1.3;font-weight:700;color:#171717;text-align:left;">
                  ${registration}<span style="color:#a3a3a3;font-weight:600;"> · </span>VIN ${vin}
                </p>
                <p style="margin:0 0 2px;font-size:13px;line-height:1.35;color:#525252;text-align:left;">Found by: ${reportedBy}</p>
                <p style="margin:0 0 8px;font-size:13px;line-height:1.35;color:#737373;text-align:left;">${when}</p>
                <p style="margin:0 0 ${photosHtml ? "8px" : "0"};font-size:14px;line-height:1.45;color:#262626;text-align:left;">${description}</p>
                ${photosHtml ? `<div style="text-align:left;">${photosHtml}</div>` : ""}
              </td>
            </tr>
          </table>
        </td>
      </tr>
    `;
  }).join("");

  return `<!DOCTYPE html>
<html>
<body style="margin:0;padding:0;background:#ffffff;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;color:#171717;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;width:100%;background:#ffffff;">
    <tr>
      <td style="padding:16px 16px;text-align:left;width:100%;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;width:100%;background:#ffffff;">
          <tr>
            <td style="padding:0 0 8px;text-align:left;">
              <h1 style="margin:0 0 10px;font-size:18px;line-height:1.3;font-weight:700;color:#171717;text-align:left;">${escapeHtml(VMU_DIGEST_TITLE)}</h1>
              <p style="margin:0 0 4px;font-size:14px;line-height:1.4;color:#404040;text-align:left;">Hello, here is your Shunters tug check report.</p>
              <p style="margin:0 0 14px;font-size:14px;line-height:1.4;color:#404040;text-align:left;">On ${reportDate} the following issues were found.</p>
            </td>
          </tr>
          <tr>
            <td style="padding:0;text-align:left;width:100%;">
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;width:100%;">
                ${blocks}
              </table>
            </td>
          </tr>
          <tr>
            <td style="padding:8px 0 0;text-align:left;">
              <table role="presentation" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;">
                <tr>
                  <td style="background:#171717;border-radius:8px;">
                    <a href="${vmuUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-block;padding:10px 14px;font-size:14px;line-height:18px;font-weight:600;color:#ffffff;text-decoration:none;">
                      <img src="${appIconUrl}" alt="" width="18" height="18" style="display:inline-block;width:18px;height:18px;border:0;border-radius:4px;vertical-align:middle;margin-right:8px;" />
                      <span style="vertical-align:middle;color:#ffffff;">Open in application</span>
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:10px 0 0;font-size:12px;line-height:1.4;color:#a3a3a3;text-align:left;">
                — Automatic Yard Rota alert. This inbox is not monitored — please do not reply.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

function extractPrecheckStoragePath(urlOrPath: string): string | null {
  const trimmed = String(urlOrPath || "").trim();
  if (!trimmed) return null;
  if (!trimmed.includes("://") && !trimmed.startsWith("/")) {
    return trimmed.replace(/^\/*/, "");
  }
  try {
    const parsed = new URL(trimmed);
    const pathname = parsed.pathname || "";
    const markers = [
      `/storage/v1/object/public/${PRECHECK_IMAGES_BUCKET}/`,
      `/storage/v1/object/sign/${PRECHECK_IMAGES_BUCKET}/`,
    ];
    for (const marker of markers) {
      const idx = pathname.indexOf(marker);
      if (idx !== -1) {
        return decodeURIComponent(pathname.slice(idx + marker.length));
      }
    }
    const match = pathname.match(
      /\/storage\/v1\/object\/(?:public|sign)\/precheck-images\/(.+)$/,
    );
    if (match?.[1]) return decodeURIComponent(match[1]);
  } catch {
    // not a URL
  }
  return null;
}

function guessImageMime(filename: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".png")) return "image/png";
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".gif")) return "image/gif";
  return "image/jpeg";
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

type SupabaseLike = {
  storage: {
    from: (bucket: string) => {
      download: (
        path: string,
      ) => Promise<{ data: Blob | null; error: { message?: string } | null }>;
      createSignedUrl: (
        path: string,
        expiresIn: number,
      ) => Promise<
        { data: { signedUrl?: string } | null; error: { message?: string } | null }
      >;
    };
  };
};

async function buildInlinePhotos(
  supabase: SupabaseLike,
  defects: DefectRow[],
): Promise<{
  attachments: SendGridAttachment[];
  photoCidsByIndex: Map<number, string[]>;
  photoFullUrlsByIndex: Map<number, string[]>;
  photoCountByIndex: Map<number, number>;
}> {
  const attachments: SendGridAttachment[] = [];
  const photoCidsByIndex = new Map<number, string[]>();
  const photoFullUrlsByIndex = new Map<number, string[]>();
  const photoCountByIndex = new Map<number, number>();
  const list = sortDefectsForDigest(defects);

  for (let index = 0; index < list.length; index++) {
    const defect = list[index];
    const urls = (defect.imageUrls || []).filter(
      (u) => typeof u === "string" && u.trim(),
    );
    if (urls.length === 0) continue;
    const cids: string[] = [];
    const fullUrls: string[] = [];
    for (let p = 0; p < urls.length; p++) {
      if (attachments.length >= MAX_PHOTO_INLINE) break;
      const path = extractPrecheckStoragePath(urls[p]);
      if (!path) continue;
      try {
        const { data, error } = await supabase.storage
          .from(PRECHECK_IMAGES_BUCKET)
          .download(path);
        if (error || !data) {
          console.warn("photo download failed", path, error?.message);
          continue;
        }
        const bytes = new Uint8Array(await data.arrayBuffer());
        if (bytes.length === 0 || bytes.length > MAX_PHOTO_BYTES) {
          console.warn("photo skipped (size)", path, bytes.length);
          continue;
        }
        const extMatch = path.match(/\.([a-zA-Z0-9]+)$/);
        const ext = (extMatch?.[1] || "jpg").toLowerCase();
        const contentId = `defect-${index}-${p}`;
        const filename = `${contentId}.${ext}`;
        attachments.push({
          content: bytesToBase64(bytes),
          filename,
          type: guessImageMime(filename),
          disposition: "inline",
          contentId,
        });
        cids.push(contentId);

        let fullUrl = "";
        try {
          const signed = await supabase.storage
            .from(PRECHECK_IMAGES_BUCKET)
            .createSignedUrl(path, 60 * 60 * 24 * 7);
          fullUrl = signed.data?.signedUrl || "";
        } catch (signErr) {
          console.warn("photo sign failed", path, signErr);
        }
        fullUrls.push(fullUrl || urls[p]);
      } catch (err) {
        console.warn("photo inline error", path, err);
      }
    }
    if (cids.length > 0) {
      photoCidsByIndex.set(index, cids);
      photoFullUrlsByIndex.set(index, fullUrls);
      photoCountByIndex.set(index, cids.length);
    }
  }

  return {
    attachments,
    photoCidsByIndex,
    photoFullUrlsByIndex,
    photoCountByIndex,
  };
}

function itemLabelFromDamage(
  itemName: string,
  source: string | null,
  labelMap: Map<string, string>,
): string {
  if (itemName && labelMap.has(itemName)) return labelMap.get(itemName)!;
  if (itemName) return itemName.replace(/_/g, " ");
  if (source === "remarks") return "Remarks";
  if (source === "during_shift") return "During shift";
  return "Check item";
}

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const gate = await requireAdminOrCron(req);
    if (!gate.ok) {
      return json(gate.status, { error: gate.error });
    }

    let body: RequestBody = {};
    try {
      body = await req.json();
    } catch {
      body = {};
    }

    const slotRaw = String(body.slot || "").trim().toLowerCase();
    if (slotRaw !== "morning" && slotRaw !== "evening") {
      return json(400, {
        error: 'slot is required: "morning" or "evening"',
      });
    }
    const slot = slotRaw as DigestSlot;
    const window = getVmuDigestWindow(slot);
    const lookbackRaw = Number(body.lookbackDays);
    const lookbackDays = Number.isFinite(lookbackRaw)
      ? Math.min(400, Math.max(0, Math.floor(lookbackRaw)))
      : 0;
    if (lookbackDays > 0) {
      const startYmd = addCalendarDaysYmd(window.londonDate, -lookbackDays);
      window.windowStart = londonWallToUtc(startYmd, "00:00:00");
      window.idempotencyKey = `digest:preview:${slot}:${window.londonDate}:d${lookbackDays}:${Date.now()}`;
    }

    const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
    if (!supabaseUrl || !serviceKey) {
      return json(500, { error: "Server configuration missing" });
    }

    const supabase = createClient(supabaseUrl, serviceKey);

    const { error: claimError } = await supabase
      .from("vmu_defect_digest_sends")
      .insert({
        idempotency_key: window.idempotencyKey,
        slot: window.slot,
        london_date: window.londonDate,
        window_start: window.windowStart.toISOString(),
        window_end: window.windowEnd.toISOString(),
        status: "queued",
        defect_count: 0,
      });

    if (claimError) {
      const code = (claimError as { code?: string }).code;
      if (code === "23505") {
        return json(200, {
          skipped: true,
          reason: "already_claimed",
          slot,
          idempotency_key: window.idempotencyKey,
        });
      }
      console.error("digest ledger claim failed", claimError);
      return json(500, { error: "Failed to claim digest send" });
    }

    const markLedger = async (
      status: "sent" | "failed" | "skipped",
      extra: {
        error_message?: string;
        recipients?: string[];
        defect_count?: number;
      } = {},
    ) => {
      await supabase
        .from("vmu_defect_digest_sends")
        .update({
          status,
          error_message: extra.error_message || null,
          recipients: extra.recipients || null,
          defect_count: extra.defect_count ?? 0,
          updated_at: new Date().toISOString(),
        })
        .eq("idempotency_key", window.idempotencyKey);
    };

    const { data: settingRows } = await supabase
      .from("settings")
      .select("key, value")
      .in("key", ["vmu_defect_alerts_enabled", "vmu_defect_alert_emails"]);

    const settings = Object.fromEntries(
      (settingRows || []).map((r: { key: string; value: string }) => [r.key, r.value]),
    );
    const enabledRaw = String(settings.vmu_defect_alerts_enabled ?? "true")
      .toLowerCase()
      .trim();
    if (enabledRaw === "false" || enabledRaw === "0" || enabledRaw === "off") {
      await markLedger("skipped", { error_message: "alerts_disabled" });
      return json(200, { skipped: true, reason: "alerts_disabled", slot });
    }

    const { data: damages, error: damagesError } = await supabase
      .from("precheck_damages")
      .select(`
        id,
        description,
        image_urls,
        source,
        repair_status,
        created_at,
        precheck_items ( item_name ),
        precheck_submissions (
          profiles:user_id ( first_name, last_name ),
          tugs (
            tug_number,
            display_name,
            locations ( name )
          )
        )
      `)
      .eq("repair_status", "open")
      .gte("created_at", window.windowStart.toISOString())
      .lt("created_at", window.windowEnd.toISOString())
      .order("created_at", { ascending: true });

    if (damagesError) {
      console.error("digest query failed", damagesError);
      await markLedger("failed", { error_message: damagesError.message });
      return json(500, { error: "Failed to load defects for digest" });
    }

    let rows = damages || [];
    // Open defect emailed only once: exclude damage_ids already marked sent.
    if (rows.length > 0) {
      const candidateIds = rows
        .map((r: { id?: string }) => String(r.id || "").trim())
        .filter(Boolean);
      const { data: alreadySent, error: sentError } = await supabase
        .from("vmu_defect_alert_sends")
        .select("damage_id")
        .eq("status", "sent")
        .in("damage_id", candidateIds);
      if (sentError) {
        console.error("already-sent lookup failed", sentError);
        await markLedger("failed", { error_message: sentError.message });
        return json(500, { error: "Failed to check already-sent defects" });
      }
      const sentSet = new Set(
        (alreadySent || []).map((r: { damage_id?: string }) =>
          String(r.damage_id || "").trim()
        ),
      );
      rows = rows.filter((r: { id?: string }) => !sentSet.has(String(r.id || "").trim()));
    }

    if (rows.length === 0) {
      await markLedger("skipped", {
        error_message: "empty_window",
        defect_count: 0,
      });
      return json(200, {
        skipped: true,
        reason: "empty_window",
        slot,
        window_start: window.windowStart.toISOString(),
        window_end: window.windowEnd.toISOString(),
      });
    }

    const itemKeys = new Set<string>();
    for (const row of rows) {
      const name = (row.precheck_items as { item_name?: string } | null)?.item_name;
      if (name) itemKeys.add(name);
    }
    const labelMap = new Map<string, string>();
    if (itemKeys.size > 0) {
      const { data: checkItems } = await supabase
        .from("precheck_check_items")
        .select("item_key, label")
        .in("item_key", [...itemKeys]);
      for (const item of checkItems || []) {
        if (item.item_key && item.label) labelMap.set(item.item_key, item.label);
      }
    }

    let defectRows: DefectRow[] = rows.map((row) => {
      const submission = row.precheck_submissions as {
        profiles?: { first_name?: string; last_name?: string } | null;
        tugs?: {
          tug_number?: string | number | null;
          display_name?: string | null;
          locations?: { name?: string } | null;
        } | null;
      } | null;
      const tug = submission?.tugs;
      const identity = resolveTugIdentity({
        tugNumber: tug?.tug_number,
        displayName: tug?.display_name,
      });
      const profile = submission?.profiles;
      const reportedBy = [profile?.first_name, profile?.last_name]
        .filter(Boolean)
        .join(" ")
        .trim() || "Unknown";
      const itemName = (row.precheck_items as { item_name?: string } | null)
        ?.item_name || "";
      const imageUrls = (Array.isArray(row.image_urls) ? row.image_urls : [])
        .filter((u: unknown): u is string => typeof u === "string" && Boolean(u.trim()));
      return {
        damageId: String(row.id || "").trim(),
        tugLabel: identity.tugLabel,
        registration: identity.registration,
        vin: identity.vin,
        itemLabel: itemLabelFromDamage(itemName, row.source || null, labelMap),
        description: String(row.description || ""),
        reportedBy,
        locationName: tug?.locations?.name || null,
        source: row.source || null,
        repairStatus: row.repair_status || null,
        createdAt: row.created_at || null,
        imageUrls,
      };
    }).filter((d) => Boolean(d.damageId));

    // Preview/lookback sends: keep the list readable (about 5–6 items).
    if (lookbackDays > 0 && defectRows.length > 6) {
      defectRows = defectRows.slice(defectRows.length - 6);
    }

    // Manual mailing list only (settings.vmu_defect_alert_emails). No auto-include of role=vmu.
    const recipients: string[] = [];
    const seen = new Set<string>();
    for (const addr of parseAgencyEmails(settings.vmu_defect_alert_emails)) {
      const key = addr.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      recipients.push(addr);
    }

    if (recipients.length === 0) {
      await markLedger("skipped", {
        error_message: "no_recipients",
        defect_count: defectRows.length,
      });
      return json(200, {
        skipped: true,
        reason: "no_recipients",
        slot,
        defect_count: defectRows.length,
      });
    }

    const sendgridKey = resolveVmuSendGridApiKey();
    const fromRaw = Deno.env.get("VMU_DEFECT_EMAIL_FROM") || "";
    const fromName = Deno.env.get("VMU_DEFECT_EMAIL_FROM_NAME") || "Shunters tug check";
    if (!sendgridKey) {
      await markLedger("failed", {
        error_message: "VMU_SENDGRID_API_KEY missing",
        defect_count: defectRows.length,
      });
      return json(500, {
        error:
          "Server email configuration missing (set VMU_SENDGRID_API_KEY)",
      });
    }
    const fromParsed = parseEmailFromAddress(fromRaw);
    if (!isValidVmuFromEmail(fromParsed.email)) {
      await markLedger("failed", {
        error_message: "Invalid VMU_DEFECT_EMAIL_FROM (require @shunters.net)",
        defect_count: defectRows.length,
      });
      return json(500, {
        error:
          "Invalid VMU_DEFECT_EMAIL_FROM — must be an @shunters.net address (not bookings)",
      });
    }

    const appBaseUrl = (Deno.env.get("APP_BASE_URL") ||
      Deno.env.get("VITE_SITE_URL") ||
      "https://shunters.net").replace(/\/$/, "");
    const siteUrl = appBaseUrl || "https://shunters.net";
    const vmuUrl = `${siteUrl}/vmu`;

    const {
      attachments,
      photoCidsByIndex,
      photoFullUrlsByIndex,
      photoCountByIndex,
    } = await buildInlinePhotos(supabase, defectRows);
    const subject = buildDigestSubject(window.windowEnd);
    const content = buildDigestBody(defectRows, {
      windowStart: window.windowStart,
      windowEnd: window.windowEnd,
      siteUrl,
      vmuUrl,
      photoCountByIndex,
    });
    const htmlContent = buildDigestHtml(defectRows, {
      windowStart: window.windowStart,
      windowEnd: window.windowEnd,
      siteUrl,
      vmuUrl,
      photoCidsByIndex,
      photoFullUrlsByIndex,
    });

    try {
      await sendViaSendGrid({
        apiKey: sendgridKey,
        from: { email: fromParsed.email, name: fromName },
        to: recipients,
        subject,
        content,
        htmlContent,
        attachments: attachments.length > 0 ? attachments : undefined,
        disableTracking: true,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      console.error("SendGrid VMU digest failed", msg);
      await markLedger("failed", {
        error_message: msg,
        recipients,
        defect_count: defectRows.length,
      });
      return json(502, { error: msg, slot });
    }

    const nowIso = new Date().toISOString();
    const perDamageRows = defectRows.map((d) => ({
      damage_id: d.damageId,
      status: "sent",
      recipients,
      error_message: null,
      updated_at: nowIso,
    }));
    const { error: perDamageError } = await supabase
      .from("vmu_defect_alert_sends")
      .upsert(perDamageRows, { onConflict: "damage_id" });
    if (perDamageError) {
      console.error("per-damage ledger upsert failed", perDamageError);
      // Email already sent — keep digest as sent but surface ledger error.
      await markLedger("sent", {
        recipients,
        defect_count: defectRows.length,
        error_message: `sent_but_ledger_failed: ${perDamageError.message}`,
      });
      return json(200, {
        success: true,
        slot,
        london_date: window.londonDate,
        defect_count: defectRows.length,
        sent: recipients.length,
        recipients,
        subject,
        from_email: fromParsed.email,
        from_name: fromName,
        window_start: window.windowStart.toISOString(),
        window_end: window.windowEnd.toISOString(),
        warning: "per_damage_ledger_failed",
      });
    }

    await markLedger("sent", {
      recipients,
      defect_count: defectRows.length,
    });
    return json(200, {
      success: true,
      slot,
      london_date: window.londonDate,
      defect_count: defectRows.length,
      sent: recipients.length,
      recipients,
      subject,
      from_email: fromParsed.email,
      from_name: fromName,
      window_start: window.windowStart.toISOString(),
      window_end: window.windowEnd.toISOString(),
    });
  } catch (error: unknown) {
    console.error("notify-vmu-defect error:", error);
    const msg = error instanceof Error ? error.message : String(error);
    return json(500, { error: `Unexpected error: ${msg}` });
  }
});
