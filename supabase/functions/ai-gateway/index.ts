// SentinelOps AI gateway — proxies Groq for LLM reasoning so the key never
// reaches the browser. Falls back gracefully with provider: "local-heuristic"
// when GROQ_API_KEY is not configured; the frontend then uses its local engine.

import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });

  try {
    if (req.method !== "POST") return json({ error: "POST required" }, 405);

    const apiKey = Deno.env.get("GROQ_API_KEY");
    if (!apiKey) {
      return json({
        provider: "local-heuristic",
        model: "local-heuristic",
        content: "",
        note: "GROQ_API_KEY not configured; frontend will use its local engine.",
      });
    }

    const body = await req.json();
    const kind = typeof body.kind === "string" ? body.kind : "assistant";
    const question = typeof body.question === "string" ? body.question.slice(0, 6000) : "";
    if (!question) return json({ error: "question required" }, 400);

    // Build the system prompt per request kind. Never accept arbitrary
    // system content from the client.
    const systemPrompts: Record<string, string> = {
      assistant:
        "You are SentinelOps AI, a senior software engineering assistant. Diagnose the engineering problem described. Respond in this structure: Category, Likely causes (ranked, with reasoning), Recommended investigation steps (safe, reversible first), Risks and limitations. Be concrete and honest about uncertainty. Never claim to have inspected systems the user did not describe. Never give destructive production commands.",
      incident:
        "You are SentinelOps AI incident analysis. Given log evidence and heuristic findings, produce: Summary, Ranked root-cause hypotheses (each with supporting evidence from the log), Alternative explanations, Safe diagnostic steps, Verification checklist. Separate confirmed facts from hypotheses. Never execute or recommend executing destructive production commands.",
      requirements:
        "You are SentinelOps AI requirements analyst. Given original and updated requirements, produce: Ambiguities, Missing information, Conflicts, Clarification questions, Scope impact assessment. Flag that estimates are not commitments.",
      code:
        "You are SentinelOps AI code reviewer. Given code and heuristic findings, produce: Findings with severity, Refactoring proposal with before/after sketch, Side effects and risks. Never claim the review is a complete static analysis.",
    };
    const system = systemPrompts[kind] ?? systemPrompts.assistant;

    const memText = Array.isArray(body.memory)
      ? (body.memory as { summary?: string; resolution?: string; similarity?: number }[])
          .slice(0, 5)
          .map((m) => `- ${m.summary ?? ""}${m.resolution ? ` (verified resolution: ${m.resolution})` : ""} [similarity ${(m.similarity ?? 0).toFixed(2)}]`)
          .join("\n")
      : "";
    const extra = typeof body.extra === "string" ? body.extra.slice(0, 8000) : "";
    const userContent = [
      `Problem: ${question}`,
      memText ? `Related verified engineering memory:\n${memText}` : "",
      extra ? `Additional context:\n${extra}` : "",
    ].filter(Boolean).join("\n\n");

    const groqRes = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "llama-3.3-70b-versatile",
        messages: [
          { role: "system", content: system },
          { role: "user", content: userContent },
        ],
        temperature: 0.3,
        max_tokens: 1400,
      }),
    });

    if (!groqRes.ok) {
      const detail = await groqRes.text().catch(() => "");
      return json({
        provider: "local-heuristic",
        model: "local-heuristic",
        content: "",
        error: `Groq request failed (${groqRes.status})`,
        detail: detail.slice(0, 300),
      });
    }

    const data = await groqRes.json();
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || content.length === 0) {
      return json({ provider: "local-heuristic", model: "local-heuristic", content: "", error: "Empty model response" });
    }

    // Audit the call (service_role bypasses RLS but not grants; audit_log grants cover insert).
    try {
      const supabase = createClient(
        Deno.env.get("SUPABASE_URL")!,
        Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
      );
      await supabase.from("audit_log").insert({
        action: "ai_gateway_call",
        entity: kind,
        detail: { model: "llama-3.3-70b-versatile" },
      });
    } catch {
      // audit failure must not break the answer
    }

    return json({ provider: "groq", model: "llama-3.3-70b-versatile", content });
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : "Unexpected error" }, 500);
  }
});
