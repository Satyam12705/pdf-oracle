import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import fs from "node:fs";
import path from "node:path";

import { appConfig } from "@/config/app-config";

const HistoryMessage = z.object({
  role: z.enum(["user", "assistant"]),
  content: z.string(),
});

const AskInput = z.object({
  question: z.string().min(1).max(2000),
  contexts: z
    .array(
      z.object({
        docName: z.string(),
        page: z.number().int().positive(),
        text: z.string(),
      }),
    )
    .max(12),
  history: z.array(HistoryMessage).max(20).default([]),
});

const NO_ANSWER = "I couldn't find this information in the uploaded documents.";

function getApiKey(): string {
  let key = process.env.OPENROUTER_API_KEY || process.env.VITE_OPENROUTER_API_KEY;
  if (!key || key.trim() === "") {
    try {
      const envPath = path.resolve(process.cwd(), ".env");
      if (fs.existsSync(envPath)) {
        const envContent = fs.readFileSync(envPath, "utf-8");
        const match = envContent.match(/OPENROUTER_API_KEY=(.+)/);
        if (match && match[1]) {
          key = match[1].trim();
        }
      }
    } catch {
      /* ignore fs error */
    }
  }
  return key ?? "";
}

export const askQuestion = createServerFn({ method: "POST" })
  .validator((data: unknown) => AskInput.parse(data))
  .handler(async ({ data }) => {
    if (data.contexts.length === 0) {
      return { answer: NO_ANSWER, model: appConfig.openrouter.model };
    }

    const apiKey = getApiKey();
    if (!apiKey) {
      throw new Error(
        "OpenRouter API key is not configured. Please set OPENROUTER_API_KEY in .env file.",
      );
    }

    const contextBlock = data.contexts
      .map(
        (c, i) =>
          `[Source ${i + 1} — "${c.docName}", page ${c.page}]\n${c.text}`,
      )
      .join("\n\n");

    const system = [
      "You are a precise document question-answering assistant.",
      "You must answer using ONLY the information in the provided context.",
      `If the answer is not contained in the context, reply EXACTLY with: "${NO_ANSWER}"`,
      "Do not use outside knowledge. Do not speculate.",
      "Be concise, accurate, and neutral. Prefer bullet points for lists.",
      "Cite supporting sources inline like [Source 1], [Source 2] where relevant.",
    ].join(" ");

    const userMessage = `Context:\n${contextBlock}\n\nQuestion: ${data.question}`;

    console.log(`[AskQuestion] Sending request to OpenRouter (model: ${appConfig.openrouter.model})...`);

    let response: Response;
    try {
      response = await fetch(`${appConfig.openrouter.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "HTTP-Referer": "https://pdf-oracle.vercel.app",
          "X-Title": "Document Q&A System",
        },
        signal: AbortSignal.timeout(25000), // 25s timeout so it never hangs
        body: JSON.stringify({
          model: appConfig.openrouter.model,
          temperature: appConfig.openrouter.temperature,
          max_tokens: appConfig.openrouter.maxTokens,
          messages: [
            { role: "system", content: system },
            ...data.history,
            { role: "user", content: userMessage },
          ],
        }),
      });
    } catch (err) {
      console.error("[AskQuestion] Network error:", err);
      throw new Error(
        `Network error while contacting OpenRouter: ${(err as Error).message}`,
      );
    }

    if (!response.ok) {
      const detail = await response.text().catch(() => "");
      console.error(`[AskQuestion] OpenRouter error ${response.status}:`, detail);
      throw new Error(
        `OpenRouter API error (${response.status}): ${detail.slice(0, 300)}`,
      );
    }

    const json = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const answer = json.choices?.[0]?.message?.content?.trim() ?? "";
    console.log("[AskQuestion] Success! Received answer length:", answer.length);
    return {
      answer: answer.length > 0 ? answer : NO_ANSWER,
      model: appConfig.openrouter.model,
    };
  });