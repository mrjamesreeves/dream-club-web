// Publish one dream as a page at /d/<slug>.
// Body: { title?, subtitle?, body, date?, symbols?, readings?: [{ mode, interpretation, questions? }] }
//   -> { url, manageToken }
// With { slug, manageToken } the page is refreshed in place: the page
// is a snapshot, and sharing again is what updates it.
// DELETE with { slug, manageToken } takes the page down.
//
// The address is the only key: a long random slug, no listing, and the
// page asks search engines to stay away. Nothing about the dreamer is
// stored, only the words they chose to send.

import { randomBytes } from "node:crypto";

const SUPABASE_URL = "https://opkalkbjecbnnavxnmdb.supabase.co";
const KEY =
  process.env.SUPABASE_ANON_KEY ||
  "sb_publishable_2cxTEoh2ZkVcMSb0e9JIDg_CK05bW4f";

const text = (value, max) => (typeof value === "string" ? value.trim().slice(0, max) : "");

export default async function handler(req, res) {
  if (req.method === "DELETE") return handleDelete(req, res);
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST, DELETE");
    return res.status(405).json({ error: "POST or DELETE" });
  }

  const body = text(req.body?.body, 40000);
  if (!body) return res.status(400).json({ error: "body required" });

  const symbols = (Array.isArray(req.body?.symbols) ? req.body.symbols : [])
    .map((s) => text(s, 40).toLowerCase())
    .filter(Boolean)
    .slice(0, 12);

  const readings = (Array.isArray(req.body?.readings) ? req.body.readings : [])
    .map((r) => ({
      mode: text(r?.mode, 30),
      interpretation: text(r?.interpretation, 12000),
      questions: (Array.isArray(r?.questions) ? r.questions : [])
        .map((q) => text(q, 400))
        .filter(Boolean)
        .slice(0, 4),
    }))
    .filter((r) => r.interpretation)
    .slice(0, 3);

  const date = text(req.body?.date, 40);
  const payload = {
    v: 1,
    title: text(req.body?.title, 120),
    subtitle: text(req.body?.subtitle, 240),
    body,
    date: date && !isNaN(Date.parse(date)) ? date : null,
    symbols,
    readings,
  };

  const { slug: existingSlug, manageToken: existingToken } = req.body ?? {};
  if (typeof existingSlug === "string" && typeof existingToken === "string") {
    const response = await rpc("dream_share_update", {
      p_slug: existingSlug,
      p_token: existingToken,
      p_payload: payload,
    });
    // A refresh that failed is not a page that is gone. Only a clear
    // "no such page for that token" goes on to make a new one, or the
    // old link would stay up with its key thrown away.
    if (!response.ok) return res.status(502).json({ error: "storage failed" });
    if ((await response.json()) === true) {
      return res.status(200).json({
        url: `https://thedream.club/d/${existingSlug}`,
        manageToken: existingToken,
      });
    }
  }

  for (let attempt = 0; attempt < 3; attempt++) {
    const slug = randomChars(16);
    const response = await rpc("dream_share_create", { p_slug: slug, p_payload: payload });
    if (response.ok) {
      const row = (await response.json())[0];
      return res.status(200).json({
        url: `https://thedream.club/d/${row.slug}`,
        manageToken: row.manage_token,
      });
    }
    const failure = await response.text();
    if (!failure.includes("23505") && !failure.includes("duplicate")) {
      return res.status(502).json({ error: "storage failed" });
    }
  }
  return res.status(502).json({ error: "slug collision" });
}

async function handleDelete(req, res) {
  const { slug, manageToken } = req.body ?? {};
  if (typeof slug !== "string" || typeof manageToken !== "string") {
    return res.status(400).json({ error: "slug and manageToken required" });
  }
  const response = await rpc("dream_share_delete", { p_slug: slug, p_token: manageToken });
  if (!response.ok) return res.status(502).json({ error: "delete failed" });
  const deleted = await response.json();
  return res.status(deleted === true ? 204 : 403).end();
}

function rpc(fn, args) {
  return fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: {
      apikey: KEY,
      authorization: `Bearer ${KEY}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(args),
  });
}

// Unguessable: 16 characters from 31 is about 79 bits.
function randomChars(n) {
  const alphabet = "abcdefghjkmnpqrstuvwxyz23456789";
  return Array.from(randomBytes(n), (b) => alphabet[b % alphabet.length]).join("");
}
