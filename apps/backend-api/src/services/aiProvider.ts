import {
  AiProviderIdSchema,
  type AiChatRequest,
  type AiChatResponseDto,
  type AiCompleteRequest,
  type AiCompleteResponseDto,
  type AiProposedEditDto,
  type AiProviderId
} from "@cloud-ide/shared";
import { ApiError } from "../errors.js";

export interface AiOverrideConfig {
  provider?: string;
  apiKey?: string;
  model?: string;
}

interface ResolvedAiConfig {
  provider: AiProviderId;
  model: string;
  apiKey: string;
}

const DEFAULT_MODELS: Record<AiProviderId, string> = {
  gemini: "gemini-2.5-flash",
  openai: "gpt-4o-mini",
  groq: "llama-3.3-70b-versatile",
  anthropic: "claude-3-5-sonnet-latest",
  ollama: "qwen2.5-coder:7b"
};

export function resolveAiConfig(override?: AiOverrideConfig): ResolvedAiConfig {
  const rawProvider = (override?.provider || process.env.AI_PROVIDER || "gemini").trim().toLowerCase();
  const parsedProvider = AiProviderIdSchema.safeParse(rawProvider);
  if (!parsedProvider.success) {
    throw new ApiError(400, "INVALID_AI_PROVIDER", `Unsupported AI provider: ${rawProvider}`);
  }
  const provider = parsedProvider.data;

  const model =
    override?.model?.trim() ||
    (provider === "gemini" ? process.env.AI_MODEL?.trim() : undefined) ||
    DEFAULT_MODELS[provider];

  let apiKey = override?.apiKey?.trim() ?? "";
  if (!apiKey) {
    if (provider === "gemini") apiKey = process.env.GEMINI_API_KEY?.trim() ?? "";
    else if (provider === "openai") apiKey = process.env.OPENAI_API_KEY?.trim() ?? "";
    else if (provider === "groq") apiKey = process.env.GROQ_API_KEY?.trim() ?? "";
    else if (provider === "anthropic") apiKey = process.env.ANTHROPIC_API_KEY?.trim() ?? "";
  }

  if (provider !== "ollama" && !apiKey) {
    throw new ApiError(
      400,
      "AI_NOT_CONFIGURED",
      `No API key configured for ${provider}. Set GEMINI_API_KEY in .env or provide a BYOK key.`
    );
  }

  return { provider, model, apiKey };
}

export function stripMarkdownCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)\r?\n?```$/);
  if (fenced) {
    return fenced[1] ?? "";
  }
  return trimmed;
}

const GEMINI_FALLBACK_MODELS = [
  "gemini-2.5-flash",
  "gemini-2.0-flash",
  "gemini-2.5-flash-lite"
];

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function callGeminiOnce(
  model: string,
  apiKey: string,
  systemPrompt: string,
  userPrompt: string,
  options: { temperature: number; maxTokens: number }
): Promise<{ ok: true; text: string } | { ok: false; status: number; errText: string }> {
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(endpoint, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: systemPrompt }] },
      contents: [{ role: "user", parts: [{ text: userPrompt }] }],
      generationConfig: {
        temperature: options.temperature,
        maxOutputTokens: options.maxTokens
      }
    })
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    return { ok: false, status: res.status, errText };
  }
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  return {
    ok: true,
    text: data.candidates?.[0]?.content?.parts?.map((p) => p.text ?? "").join("") ?? ""
  };
}

async function callProvider(
  config: ResolvedAiConfig,
  systemPrompt: string,
  userPrompt: string,
  options: { temperature: number; maxTokens: number }
): Promise<{ text: string; model: string }> {
  if (config.provider === "gemini") {
    const candidates = [
      config.model,
      ...GEMINI_FALLBACK_MODELS.filter((m) => m !== config.model)
    ];

    let lastStatus = 502;
    let lastErr = "";

    for (let i = 0; i < candidates.length; i += 1) {
      const model = candidates[i]!;
      let attempt = await callGeminiOnce(model, config.apiKey, systemPrompt, userPrompt, options);
      if (!attempt.ok && (attempt.status === 503 || attempt.status === 429) && i === 0) {
        await sleep(350);
        attempt = await callGeminiOnce(model, config.apiKey, systemPrompt, userPrompt, options);
      }

      if (attempt.ok) {
        return { text: attempt.text, model };
      }

      lastStatus = attempt.status;
      lastErr = attempt.errText;
      console.error(
        `[aiProvider] Gemini API error (${attempt.status}) for model ${model}:`,
        attempt.errText.slice(0, 300)
      );

      // Only fall back to alternate models on transient capacity/rate-limit errors (503/429) or 404 model unavailable
      if (attempt.status !== 503 && attempt.status !== 429 && attempt.status !== 404) {
        break;
      }
    }

    if (lastStatus === 503 || lastStatus === 429) {
      throw new ApiError(
        503,
        "AI_UNAVAILABLE",
        "Gemini models are temporarily experiencing high demand (503). Please try again in a few seconds."
      );
    }
    throw new ApiError(502, "AI_PROVIDER_ERROR", `Gemini API error (${lastStatus}): ${lastErr.slice(0, 200)}`);
  }

  if (config.provider === "openai" || config.provider === "groq") {
    const url =
      config.provider === "groq"
        ? "https://api.groq.com/openai/v1/chat/completions"
        : "https://api.openai.com/v1/chat/completions";
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${config.apiKey}`
      },
      body: JSON.stringify({
        model: config.model,
        temperature: options.temperature,
        max_tokens: options.maxTokens,
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ]
      })
    });
    if (!res.ok) {
      throw new ApiError(502, "AI_PROVIDER_ERROR", `${config.provider} API error (${res.status})`);
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    return { text: data.choices?.[0]?.message?.content ?? "", model: config.model };
  }

  if (config.provider === "anthropic") {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": config.apiKey,
        "anthropic-version": "2023-06-01"
      },
      body: JSON.stringify({
        model: config.model,
        max_tokens: options.maxTokens,
        temperature: options.temperature,
        system: systemPrompt,
        messages: [{ role: "user", content: userPrompt }]
      })
    });
    if (!res.ok) {
      throw new ApiError(502, "AI_PROVIDER_ERROR", `Anthropic API error (${res.status})`);
    }
    const data = (await res.json()) as {
      content?: Array<{ text?: string }>;
    };
    return { text: data.content?.map((c) => c.text ?? "").join("") ?? "", model: config.model };
  }

  // Ollama local fallback
  const baseUrl = process.env.OLLAMA_BASE_URL ?? "http://127.0.0.1:11434";
  const res = await fetch(`${baseUrl}/api/chat`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      model: config.model,
      stream: false,
      options: { temperature: options.temperature, num_predict: options.maxTokens },
      messages: [
        { role: "system", content: systemPrompt },
        { role: "user", content: userPrompt }
      ]
    })
  });
  if (!res.ok) {
    throw new ApiError(502, "AI_PROVIDER_ERROR", `Ollama API error (${res.status})`);
  }
  const data = (await res.json()) as { message?: { content?: string } };
  return { text: data.message?.content ?? "", model: config.model };
}

export async function generateInlineCompletion(
  input: AiCompleteRequest,
  override?: AiOverrideConfig
): Promise<AiCompleteResponseDto> {
  const config = resolveAiConfig(override);
  const systemPrompt =
    "You are an inline code completion engine. Return ONLY the raw code to insert at <CURSOR> with no markdown fences, no explanations, and no repeated prefix/suffix.";
  const userPrompt = [
    `File: ${input.filePath} (${input.language})`,
    "Code:",
    `${input.prefix.slice(-4000)}<CURSOR>${input.suffix.slice(0, 1500)}`
  ].join("\n");

  const result = await callProvider(config, systemPrompt, userPrompt, {
    temperature: 0.1,
    maxTokens: 120
  });

  return {
    completion: stripMarkdownCodeFences(result.text),
    model: result.model,
    provider: config.provider
  };
}

export async function generateAgentReply(
  input: AiChatRequest,
  override?: AiOverrideConfig
): Promise<AiChatResponseDto> {
  const config = resolveAiConfig(override);
  const isBuild = input.mode === "build";

  const systemPrompt = isBuild
    ? [
        "You are an expert Cloud IDE coding agent in Build mode.",
        "Respond with valid JSON matching:",
        '{"reply": "concise explanation", "proposedEdits": [{"path": "relative/path", "content": "full updated file content", "summary": "short change summary"}], "suggestedCommands": ["optional shell command"]}',
        "Only include proposedEdits when file changes are helpful."
      ].join(" ")
    : "You are an expert Cloud IDE coding assistant in Ask mode. Be concise, accurate, and reference the active file context when relevant.";

  const contextLines: string[] = [`User request: ${input.message}`];
  if (input.workspaceFiles && input.workspaceFiles.length > 0) {
    contextLines.push(`Workspace files: ${input.workspaceFiles.slice(0, 60).join(", ")}`);
  }
  if (input.activeFile) {
    contextLines.push(
      `Active file (${input.activeFile.path}, ${input.activeFile.language}):\n\`\`\`${input.activeFile.language}\n${input.activeFile.content.slice(0, 16_000)}\n\`\`\``
    );
  }
  if (input.selection) {
    contextLines.push(`Selected code:\n\`\`\`\n${input.selection}\n\`\`\``);
  }

  const result = await callProvider(config, systemPrompt, contextLines.join("\n\n"), {
    temperature: isBuild ? 0.2 : 0.35,
    maxTokens: 2048
  });

  if (isBuild) {
    const cleaned = stripMarkdownCodeFences(result.text);
    try {
      const parsed = JSON.parse(cleaned) as {
        reply?: unknown;
        proposedEdits?: unknown;
        suggestedCommands?: unknown;
      };
      const proposedEdits = Array.isArray(parsed.proposedEdits)
        ? parsed.proposedEdits.filter(
            (e): e is AiProposedEditDto =>
              typeof e === "object" &&
              e !== null &&
              typeof (e as AiProposedEditDto).path === "string" &&
              typeof (e as AiProposedEditDto).content === "string" &&
              typeof (e as AiProposedEditDto).summary === "string"
          )
        : undefined;
      const suggestedCommands = Array.isArray(parsed.suggestedCommands)
        ? parsed.suggestedCommands.filter((c): c is string => typeof c === "string" && c.trim().length > 0)
        : undefined;

      return {
        reply: typeof parsed.reply === "string" ? parsed.reply : result.text,
        ...(proposedEdits && proposedEdits.length > 0 ? { proposedEdits } : {}),
        ...(suggestedCommands && suggestedCommands.length > 0 ? { suggestedCommands } : {}),
        model: result.model,
        provider: config.provider
      };
    } catch {
      // Fall back to plain reply if model did not emit JSON
    }
  }

  return {
    reply: result.text,
    model: result.model,
    provider: config.provider
  };
}
