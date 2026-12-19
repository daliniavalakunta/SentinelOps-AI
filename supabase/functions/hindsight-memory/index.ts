import { serve } from "https://deno.land/std@0.224.0/http/server.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), {
      status,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });

  if (req.method !== "POST") return json({ error: "POST required" }, 405);

  try {
    const apiKey = Deno.env.get("HINDSIGHT_API_KEY");
    const bankId = Deno.env.get("HINDSIGHT_BANK_ID");

    if (!apiKey || !bankId) {
      return json({ error: "Hindsight server secrets are not configured." }, 500);
    }

    const { action, query, content } = await req.json();

    let endpoint = "";
    let body: Record<string, unknown>;

    if (action === "recall") {
      if (typeof query !== "string" || query.trim().length < 3) {
        return json({ error: "A recall query of at least 3 characters is required." }, 400);
      }
      endpoint = "recall";
      body = { query: query.trim(), budget: "mid", max_tokens: 2000 };
    } else if (action === "retain") {
      if (typeof content !== "string" || content.trim().length < 10) {
        return json({ error: "Memory content is required." }, 400);
      }
      endpoint = "";
      body = { items: [{ content: content.trim() }] };
    } else {
      return json({ error: "Action must be recall or retain." }, 400);
    }

    const url = `https://api.hindsight.ai/v1/default/banks/${encodeURIComponent(bankId)}/memories${endpoint ? `/${endpoint}` : ""}`;

    const response = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
    });

    const result = await response.json().catch(() => ({}));

    if (!response.ok) {
      return json({
        error: "Hindsight API request failed.",
        status: response.status,
        details: result,
      }, response.status);
    }

    return json({ success: true, action, result });
  } catch (error) {
    return json({
      error: error instanceof Error ? error.message : "Unexpected Hindsight error",
    }, 500);
  }
});
