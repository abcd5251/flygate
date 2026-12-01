import "server-only";

export interface Mail {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export type MailResult = { sent: true } | { sent: false; reason: string };

export interface Mailer {
  send(mail: Mail): Promise<MailResult>;
}

export const RESEND_API = "https://api.resend.com/emails";

/**
 * Email through Resend (plain fetch). Without an API key nothing is sent: the mail goes to the
 * server log instead, and the trip page says the email was not sent.
 */
export function resendMailer(apiKey: string | undefined, from: string, fetcher: typeof fetch = fetch, log: (line: string) => void = console.log): Mailer {
  return {
    async send(mail) {
      if (!apiKey) {
        log(`[trips] RESEND_API_KEY is not set; email to ${mail.to} not sent:\n${mail.subject}\n${mail.text}`);
        return { sent: false, reason: "RESEND_API_KEY is not set on the server" };
      }
      let res: Response;
      try {
        res = await fetcher(RESEND_API, {
          method: "POST",
          headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
          body: JSON.stringify({ from, to: [mail.to], subject: mail.subject, text: mail.text, html: mail.html }),
          signal: AbortSignal.timeout(15_000),
        });
      } catch (err) {
        return { sent: false, reason: `Resend unreachable: ${err instanceof Error ? err.message : String(err)}` };
      }
      if (res.ok) return { sent: true };
      const body = (await res.json().catch(() => ({}))) as { message?: string };
      return { sent: false, reason: `Resend refused (HTTP ${res.status}): ${body.message ?? "no reason given"}` };
    },
  };
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** A short email with one button. Every value is escaped. */
export function buttonMail(o: { to: string; subject: string; lines: string[]; button?: { label: string; url: string }; footer: string }): Mail {
  const text = [...o.lines, ...(o.button ? ["", `${o.button.label}: ${o.button.url}`] : []), "", o.footer].join("\n");
  const html = `<!doctype html><html><body style="margin:0;background:#0b0f1a;font-family:-apple-system,Segoe UI,Roboto,sans-serif;color:#e8ecf5">
<div style="max-width:520px;margin:0 auto;padding:32px 24px">
<p style="font-size:12px;letter-spacing:.18em;text-transform:uppercase;color:#d7ff3a;margin:0 0 16px">FlyGate agent</p>
${o.lines.map((l) => `<p style="font-size:15px;line-height:1.55;margin:0 0 10px">${escapeHtml(l)}</p>`).join("\n")}
${o.button ? `<p style="margin:24px 0"><a href="${escapeHtml(o.button.url)}" style="display:inline-block;background:#d7ff3a;color:#0b0f1a;font-weight:700;text-decoration:none;padding:12px 22px;border-radius:12px">${escapeHtml(o.button.label)}</a></p>` : ""}
<p style="font-size:12px;line-height:1.5;color:#8a93a8;margin:24px 0 0">${escapeHtml(o.footer)}</p>
</div></body></html>`;
  return { to: o.to, subject: o.subject, text, html };
}
